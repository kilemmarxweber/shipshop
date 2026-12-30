/**
 * Notifications de commande par rôle : acheteur, vendeur, livreur et
 * responsables d'un partenaire de livraison. Complète le moteur de livraison
 * (lib/delivery/service.ts), qui prévient déjà l'acheteur à chaque étape.
 *
 * Chaque envoi a une clé unique : un double clic, une reprise ou deux routes
 * qui signalent le même événement ne produisent qu'une seule notification.
 * Aucune de ces fonctions ne lève : la commande ne dépend pas d'un envoi.
 */
import { after } from "next/server";
import { incidentLabel } from "@/lib/delivery/messages";
import { hasRealEmail } from "@/lib/email-claim";
import { publicAppUrl } from "@/lib/email/email-layout";
import { getMessagingConfig } from "@/lib/messaging/config";
import { sendDirectEmail } from "@/lib/messaging/direct";
import { enqueueNotificationSafe, type NotificationInput } from "@/lib/notify/engine";
import type { CancelReasonCode } from "@/lib/order-cancel";
import {
  cancelReasonLabel,
  lossLabel,
  renderOrderNotice,
  type OrderNotice,
  type OrderNoticeVars,
} from "@/lib/notify/order-notice-text";
import { prisma, withDbRetry } from "@/lib/prisma";
import { SYSTEM_ORG_SLUG } from "@/lib/system-org";
import { normalizeUserLocale, type UserLocale } from "@/lib/user-locale";

/** Après la réponse HTTP ; hors requête (worker), tout de suite. */
export function scheduleNotice(label: string, work: () => Promise<unknown>) {
  const run = () => work().catch((error) => console.error(`[notify] ${label}`, error));
  try {
    after(run);
  } catch {
    void run();
  }
}

async function loadOrder(orderId: string) {
  return withDbRetry(() =>
    prisma.order.findUnique({
      where: { id: orderId },
      select: {
        id: true,
        buyerId: true,
        status: true,
        shopId: true,
        missionId: true,
        product: { select: { title: true } },
        shop: { select: { name: true, ownerUserId: true } },
        courierId: true,
        courier: {
          select: { id: true, name: true, firstName: true, userId: true, companyId: true },
        },
        handover: {
          select: {
            shipment: {
              select: { id: true, partner: { select: { companyId: true, company: { select: { legalName: true } } } } },
            },
          },
        },
      },
    }),
  );
}

type NoticeOrder = NonNullable<Awaited<ReturnType<typeof loadOrder>>>;

async function recipients(userIds: string[]) {
  const users = await withDbRetry(() =>
    prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, locale: true, email: true } }),
  );
  return new Map(users.map((user) => [user.id, { locale: normalizeUserLocale(user.locale), email: user.email }]));
}

const OPEN_APP: Record<UserLocale, string> = { fr: "Ouvrir Kwetu Shop", en: "Open Kwetu Shop", pt: "Abrir a Kwetu Shop" };

/** E-mail d'un événement important ; un envoi raté ne bloque rien. */
async function mailNotice(
  to: string | null | undefined,
  text: { title: string; body: string },
  href: string | null | undefined,
  locale: UserLocale,
) {
  if (!to || !hasRealEmail(to)) return;
  try {
    if (!(await getMessagingConfig()).notifyEmail) return;
    await sendDirectEmail({
      to,
      subject: `Kwetu Shop · ${text.title}`,
      title: text.title,
      text: text.body,
      cta: { href: `${publicAppUrl()}${href ?? ""}`, label: OPEN_APP[locale] },
    });
  } catch (error) {
    console.error("[notify] email", error instanceof Error ? error.message : error);
  }
}

/** Texte déjà rédigé : cloche, push et e-mail, une seule fois par `dedupeKey`. */
export async function sendImportant(
  userIds: string[],
  input: Omit<NotificationInput, "userId" | "dedupeKey"> & { dedupeKey: string },
) {
  const ids = [...new Set(userIds)];
  if (!ids.length) return;
  const users = await recipients(ids);
  await Promise.all(
    ids.map(async (userId) => {
      const { created } = await enqueueNotificationSafe({ ...input, userId, dedupeKey: `${input.dedupeKey}:${userId}` });
      const user = users.get(userId);
      if (created) void mailNotice(user?.email, input, input.href, user?.locale ?? "fr");
    }),
  );
}

/** Équipe Kwetu Shop (propriétaires et administrateurs). */
export async function platformUserIds() {
  const members = await withDbRetry(() =>
    prisma.member.findMany({
      where: { organization: { slug: SYSTEM_ORG_SLUG }, role: { in: ["owner", "admin"] } },
      select: { userId: true },
    }),
  );
  return members.map((member) => member.userId);
}

/** Responsables d'une société de livraison. */
async function companyUserIds(companyId: string) {
  const members = await withDbRetry(() =>
    prisma.courierCompanyMember.findMany({ where: { companyId }, select: { userId: true } }),
  );
  return members.map((member) => member.userId);
}

type Send = {
  key: OrderNotice;
  userId: string;
  dedupeKey: string;
  vars: (locale: UserLocale) => OrderNoticeVars;
  /** Événement important : aussi par e-mail. */
  email?: boolean;
} & Pick<NotificationInput, "category" | "priority" | "href" | "data" | "groupKey">;

async function send(list: Send[]) {
  if (!list.length) return;
  const users = await recipients([...new Set(list.map((item) => item.userId))]);
  for (const { key, vars, email, ...rest } of list) {
    const user = users.get(rest.userId);
    const lang = user?.locale ?? "fr";
    const text = renderOrderNotice(key, vars(lang), lang);
    const { created } = await enqueueNotificationSafe({ ...rest, eventType: key, ...text });
    // Déjà envoyée : pas de second e-mail non plus.
    if (created && email) void mailNotice(user?.email, text, rest.href, lang);
  }
}

const courierName = (courier: NoticeOrder["courier"]) =>
  courier?.firstName?.trim() || courier?.name?.trim() || "";

// ─── Acheteur ────────────────────────────────────────────────────

/** Paiement accepté : une seule notification par passage en caisse. */
export async function notifyBuyerOrdersPaid(orderIds: string[]) {
  const ids = [...new Set(orderIds)].sort();
  const order = ids.length ? await loadOrder(ids[0]) : null;
  if (!order) return;
  const many = ids.length > 1;
  await send([
    {
      key: many ? "BUYER_ORDERS_PAID" : "BUYER_ORDER_PAID",
      userId: order.buyerId,
      category: "orders",
      priority: "high",
      href: many ? "/orders" : `/orders/${order.id}`,
      data: many ? { orderIds: ids.slice(0, 20) } : { orderId: order.id },
      dedupeKey: `order-paid:${order.id}`,
      groupKey: `order-paid-${order.id}`,
      vars: () => ({ product: order.product.title, shop: order.shop.name, count: ids.length }),
    },
  ]);
}

// ─── Vendeur ─────────────────────────────────────────────────────

/** Réception confirmée par le client : la vente est réglée au vendeur. */
export async function notifySellerSalePaid(orderId: string) {
  const order = await loadOrder(orderId);
  if (!order?.shop.ownerUserId || order.shop.ownerUserId === order.buyerId) return;
  await send([
    {
      key: "SELLER_SALE_PAID",
      userId: order.shop.ownerUserId,
      category: "orders",
      priority: "high",
      href: "/shops/orders",
      data: { orderId: order.id },
      dedupeKey: `sale-paid:${order.id}`,
      groupKey: `order-${order.id}`,
      vars: () => ({ product: order.product.title }),
    },
  ]);
}

// ─── Annulation ──────────────────────────────────────────────────

/**
 * Commande annulée : prévient l'autre partie, et le livreur encore chargé du
 * colis (avec son partenaire) pour qu'il ne se déplace pas pour rien.
 */
export async function notifyOrderCancelled(
  orderId: string,
  input: { by: "seller"; reason: CancelReasonCode } | { by: "buyer" },
) {
  const order = await loadOrder(orderId);
  if (!order) return;
  const list: Send[] = [];
  if (input.by === "seller") {
    list.push({
      key: "BUYER_ORDER_CANCELLED",
      userId: order.buyerId,
      category: "orders",
      priority: "high",
      href: `/orders/${order.id}`,
      data: { orderId: order.id },
      dedupeKey: `order-cancelled:${order.id}:buyer`,
      groupKey: `order-${order.id}`,
      vars: (locale) => ({
        product: order.product.title,
        shop: order.shop.name,
        reason: cancelReasonLabel(input.reason, locale),
      }),
    });
  } else if (order.shop.ownerUserId && order.shop.ownerUserId !== order.buyerId) {
    list.push({
      key: "SELLER_ORDER_CANCELLED",
      userId: order.shop.ownerUserId,
      category: "orders",
      priority: "high",
      href: "/shops/orders",
      data: { orderId: order.id },
      dedupeKey: `order-cancelled:${order.id}:seller`,
      groupKey: `order-${order.id}`,
      vars: () => ({ product: order.product.title }),
    });
  }
  await send(list);
  if (order.courier) await notifyCourierRemoved(order.id, order.courier.id, "cancelled");
}

// ─── Livreur ─────────────────────────────────────────────────────

/** Course retirée à un livreur : commande annulée ou confiée à un autre. */
export async function notifyCourierRemoved(
  orderId: string,
  courierId: string,
  cause: "cancelled" | "reassigned",
) {
  const [order, courier] = await Promise.all([
    loadOrder(orderId),
    withDbRetry(() =>
      prisma.courier.findUnique({
        where: { id: courierId },
        select: { id: true, name: true, firstName: true, userId: true, companyId: true },
      }),
    ),
  ]);
  if (!order || !courier) return;
  // Missions regroupées chez le même livreur : rien ne lui est retiré.
  if (cause === "reassigned" && order.courierId === courier.id) return;
  if (courier.userId) {
    await send([
      {
        key: cause === "cancelled" ? "COURIER_JOB_CANCELLED" : "COURIER_JOB_REASSIGNED",
        userId: courier.userId,
        category: "delivery",
        // Critique : le livreur est peut-être déjà en chemin.
        priority: "critical",
        href: "/courier",
        data: { orderId: order.id },
        dedupeKey: `dlv-courier:${order.id}:${cause}:${courier.id}`,
        groupKey: `job-${order.id}`,
        vars: () => ({ product: order.product.title, shop: order.shop.name }),
      },
    ]);
  }
  // Réattribution dans la même société : le partenaire suit le nouveau livreur.
  if (cause === "reassigned" && order.courier?.companyId === courier.companyId) return;
  await notifyPartner(order, courier, "PARTNER_JOB_CANCELLED", { suffix: courier.id });
}

/** Une boutique est prévenue une fois par livreur, même pour plusieurs articles. */
async function notifyShopAboutCourier(orderId: string, key: "SHOP_COURIER_CHANGED" | "SHOP_COURIER_ARRIVED") {
  const order = await loadOrder(orderId);
  if (!order?.shop.ownerUserId || !order.courier) return;
  await send([
    {
      key,
      userId: order.shop.ownerUserId,
      category: "orders",
      priority: "high",
      href: "/shops/orders",
      data: { orderId: order.id },
      dedupeKey: `${key}:${order.missionId ?? order.id}:${order.shopId}:${order.courier.id}`,
      groupKey: `order-${order.id}`,
      vars: () => ({ courier: courierName(order.courier), product: order.product.title }),
    },
  ]);
}

/** Le livreur est à la boutique : elle prépare l'étiquette à scanner. */
export const notifyShopCourierArrived = (orderId: string) => notifyShopAboutCourier(orderId, "SHOP_COURIER_ARRIVED");

/** La société ou Kwetu Shop a changé le livreur avant le retrait. */
export const notifyShopCourierChanged = (orderId: string) => notifyShopAboutCourier(orderId, "SHOP_COURIER_CHANGED");

/**
 * Colis déjà en route confié à un autre livreur : l'un doit le remettre, l'autre
 * le scanner. Le client n'est prévenu qu'au scan, quand le colis a changé de mains.
 */
export async function notifyTransferRequested(
  orderId: string,
  /** `turn` : rang du changement, pour prévenir à nouveau si la course revient. */
  move: { fromCourierId: string; toCourierId: string; turn: number },
) {
  const [order, couriers] = await Promise.all([
    loadOrder(orderId),
    withDbRetry(() =>
      prisma.courier.findMany({
        where: { id: { in: [move.fromCourierId, move.toCourierId] } },
        select: { id: true, name: true, firstName: true, userId: true, companyId: true },
      }),
    ),
  ]);
  const from = couriers.find((courier) => courier.id === move.fromCourierId) ?? null;
  const to = couriers.find((courier) => courier.id === move.toCourierId) ?? null;
  if (!order || !from || !to) return;
  const common = {
    category: "delivery" as const,
    priority: "critical" as const,
    href: "/courier",
    data: { orderId: order.id },
    groupKey: `job-${order.id}`,
  };
  const list: Send[] = [];
  if (from.userId) {
    list.push({
      ...common,
      key: "COURIER_TRANSFER_OUT",
      userId: from.userId,
      dedupeKey: `transfer-out:${order.id}:${move.turn}`,
      vars: () => ({ courier: courierName(to), product: order.product.title }),
    });
  }
  if (to.userId) {
    list.push({
      ...common,
      key: "COURIER_TRANSFER_IN",
      userId: to.userId,
      dedupeKey: `transfer-in:${order.id}:${move.turn}`,
      vars: () => ({ courier: courierName(from), product: order.product.title }),
    });
  }
  await send(list);
}

// ─── Retour à la boutique ────────────────────────────────────────

/**
 * Colis collecté que le livreur veut rapporter : la boutique autorise, puis
 * confirme qu'elle l'a en main ; un colis venu d'une autre ville revient au
 * point de retrait. `at` : date de la demande, un colis relivré puis rapporté
 * une seconde fois prévient à nouveau.
 */
export async function notifyReturnStep(orderId: string, step: "requested" | "authorized" | "confirmed", at: Date) {
  const order = await loadOrder(orderId);
  if (!order) return;
  const suffix = String(at.getTime());
  const shipment = order.handover?.shipment;
  const point = shipment?.partner;
  const names = () => ({
    courier: courierName(order.courier),
    product: order.product.title,
    shop: point?.company.legalName ?? order.shop.name,
  });
  const common = { priority: "high" as const, data: { orderId: order.id }, vars: names };
  const list: Send[] = [];
  if (step === "requested") {
    const keepers = point ? await companyUserIds(point.companyId) : order.shop.ownerUserId ? [order.shop.ownerUserId] : [];
    for (const userId of keepers) {
      list.push({
        ...common,
        key: "SHOP_RETURN_REQUESTED",
        userId,
        category: "orders",
        href: point ? `/partner/shipment?id=${shipment!.id}` : "/shops/orders",
        dedupeKey: `return-declared:${order.id}:${suffix}${point ? `:${userId}` : ""}`,
        groupKey: "shop-orders",
        email: true,
      });
    }
  } else if (step === "authorized") {
    list.push({
      ...common,
      key: "BUYER_RETURN_AUTHORIZED",
      userId: order.buyerId,
      category: "delivery",
      href: `/orders/${order.id}`,
      dedupeKey: `return-ok:${order.id}:${suffix}:buyer`,
      groupKey: `order-${order.id}`,
      email: true,
    });
  }
  if (step !== "requested" && order.courier?.userId) {
    list.push({
      ...common,
      key: step === "authorized" ? "COURIER_RETURN_AUTHORIZED" : "COURIER_RETURN_CONFIRMED",
      userId: order.courier.userId,
      category: "delivery",
      href: "/courier",
      dedupeKey: `return-${step === "authorized" ? "ok" : "done"}:${order.id}:${suffix}:courier`,
      groupKey: `job-${order.id}`,
    });
  }
  await send(list);
  // Le retour confirmé est déjà suivi par le partenaire (PARTNER_RETURNED) ; le
  // point de retrait qui reprend le colis de son livreur vient d'être prévenu.
  if (step !== "confirmed" && point?.companyId !== order.courier?.companyId) {
    await notifyPartner(order, order.courier, step === "requested" ? "PARTNER_RETURN_REQUESTED" : "PARTNER_RETURN_AUTHORIZED", {
      suffix,
    });
  }
}

/**
 * Article déjà remis que le client rapporte : retour accepté, puis reçu. La
 * boutique est prévenue quand c'est Kwetu Shop qui accepte à sa place.
 */
export async function notifyItemReturn(
  orderId: string,
  issueId: string,
  step: "AUTHORIZED" | "RECEIVED",
  actorUserId: string,
) {
  const order = await loadOrder(orderId);
  if (!order) return;
  // Article livré à nouveau puis rendu encore : chaque retour a son alerte.
  const turns = await withDbRetry(() =>
    prisma.deliveryEvent.count({
      where: {
        orderId,
        AND: [
          { meta: { path: ["action"], equals: "issue_return_authorized" } },
          { meta: { path: ["issueId"], equals: issueId } },
        ],
      },
    }),
  );
  const turn = turns > 1 ? `:${turns}` : "";
  const common = {
    priority: "high" as const,
    category: "orders" as const,
    data: { orderId: order.id },
    groupKey: `order-${order.id}`,
    email: true,
    vars: () => ({ product: order.product.title, shop: order.shop.name }),
  };
  const list: Send[] = [
    {
      ...common,
      key: step === "AUTHORIZED" ? "BUYER_ITEM_RETURN_AUTHORIZED" : "BUYER_ITEM_RETURN_RECEIVED",
      userId: order.buyerId,
      href: `/orders/${order.id}`,
      dedupeKey: `item-return:${issueId}:${step}:buyer${turn}`,
    },
  ];
  const owner = order.shop.ownerUserId;
  if (step === "AUTHORIZED" && owner && owner !== actorUserId) {
    list.push({
      ...common,
      key: "SHOP_ITEM_RETURN_AUTHORIZED",
      userId: owner,
      href: "/messages",
      dedupeKey: `item-return:${issueId}:${step}:shop${turn}`,
    });
  }
  await send(list);
}

// ─── Trajets payés après un signalement ─────────────────────────

/** La boutique propose de livrer l'article à nouveau : le client paie la course. */
export async function notifyRunOffered(orderId: string, key: string, price: string | null) {
  const order = await loadOrder(orderId);
  if (!order) return;
  await send([
    {
      key: "BUYER_RUN_OFFERED",
      userId: order.buyerId,
      category: "orders",
      priority: "high",
      href: `/orders/${order.id}`,
      data: { orderId: order.id },
      dedupeKey: `run-offered:${key}`,
      groupKey: `order-${order.id}`,
      email: true,
      vars: () => ({ product: order.product.title, shop: order.shop.name, amount: price ? ` (${price})` : "" }),
    },
  ]);
}

const THE_CLIENT: Record<UserLocale, string> = { fr: "le client", en: "the customer", pt: "o cliente" };

export type RunEvent = "PAID" | "COURIER" | "PICKED" | "DELIVERED" | "CANCELLED";

/** Étape d'une course : chacun apprend ce qu'il a à faire, et lui seul. */
export async function notifyIssueRun(missionId: string, event: RunEvent, removedCourierId?: string | null) {
  const run = await withDbRetry(() =>
    prisma.deliveryMission.findUnique({
      where: { id: missionId },
      select: {
        id: true,
        kind: true,
        stops: true,
        feeCents: true,
        refundedAt: true,
        courier: { select: { id: true, name: true, firstName: true, userId: true, companyId: true } },
      },
    }),
  );
  const stops = run?.stops as { name: string; shopId: string; orderId: string }[] | undefined;
  const order = stops?.[0] && (await loadOrder(stops[0].orderId));
  if (!run || !stops || !order || (event === "CANCELLED" && !run.refundedAt)) return;
  const back = run.kind === "ISSUE_BACK";
  const turn = run.courier?.id ?? "none";
  const common = {
    category: "orders" as const,
    priority: "high" as const,
    data: { orderId: order.id, missionId: run.id },
    groupKey: `order-${order.id}`,
    vars: () => ({ product: order.product.title, shop: order.shop.name, courier: courierName(run.courier) }),
  };
  const list: Send[] = [];
  const toShop = (key: OrderNotice, suffix = "") => {
    if (!order.shop.ownerUserId) return;
    list.push({ ...common, key, userId: order.shop.ownerUserId, href: "/messages", dedupeKey: `run:${run.id}:${key}${suffix}` });
  };
  const toBuyer = (key: OrderNotice) =>
    list.push({ ...common, key, userId: order.buyerId, href: `/orders/${order.id}`, dedupeKey: `run:${run.id}:${key}` });
  const toCourier = (key: OrderNotice, userId: string, courierId: string) =>
    list.push({
      ...common,
      key,
      userId,
      category: "delivery",
      priority: "critical",
      href: "/courier",
      dedupeKey: `run:${run.id}:${key}:${courierId}`,
      groupKey: `job-${run.id}`,
      vars: (locale) => ({
        product: order.product.title,
        shop: order.shop.name,
        from: back ? THE_CLIENT[locale] : order.shop.name,
        to: back ? order.shop.name : THE_CLIENT[locale],
      }),
    });

  if (event === "PAID" || event === "COURIER") {
    if (run.courier) {
      if (run.courier.userId) toCourier("COURIER_RUN_NEW", run.courier.userId, run.courier.id);
      toShop(back ? "SHOP_RUN_BACK_PAID" : "SHOP_RUN_AGAIN_PAID", `:${turn}`);
    }
  } else if (event === "PICKED") {
    if (!back) toBuyer("BUYER_RUN_ON_THE_WAY");
  } else if (event === "DELIVERED") {
    toShop("SHOP_RUN_DELIVERED");
  } else {
    if (run.courier?.userId) toCourier("COURIER_JOB_CANCELLED", run.courier.userId, run.courier.id);
    toShop("SHOP_RUN_CANCELLED");
    if (run.feeCents > 0) toBuyer("BUYER_RUN_CANCELLED");
  }
  if (removedCourierId) {
    const removed = await withDbRetry(() =>
      prisma.courier.findUnique({ where: { id: removedCourierId }, select: { userId: true } }),
    );
    if (removed?.userId) toCourier("COURIER_JOB_REASSIGNED", removed.userId, removedCourierId);
  }
  await send(list);
}

// ─── Colis perdu ou abîmé ────────────────────────────────────────

/** Perte déclarée : le client et la boutique savent ce qui va suivre. */
export async function notifyLossDeclared(orderId: string, claim: { id: string; type: string }) {
  const order = await loadOrder(orderId);
  if (!order) return;
  const vars = (locale: UserLocale) => ({ product: order.product.title, reason: lossLabel(claim.type, locale) });
  const list: Send[] = [
    {
      key: "BUYER_LOSS_DECLARED",
      userId: order.buyerId,
      category: "delivery",
      priority: "high",
      href: `/orders/${order.id}`,
      data: { orderId: order.id },
      dedupeKey: `loss-declared-buyer:${claim.id}`,
      groupKey: `order-${order.id}`,
      email: true,
      vars,
    },
  ];
  if (order.shop.ownerUserId) {
    list.push({
      key: "SHOP_LOSS_DECLARED",
      userId: order.shop.ownerUserId,
      category: "orders",
      priority: "high",
      href: "/shops/orders",
      data: { orderId: order.id },
      dedupeKey: `loss-declared-shop:${claim.id}`,
      groupKey: `order-${order.id}`,
      email: true,
      vars,
    });
  }
  await send(list);
}

/** Dossier de perte, côté client : remboursé, ou nouvel article en route. */
export async function notifyLossBuyer(orderId: string, claim: { id: string; type: string }, replacementOrderId: string | null) {
  const order = await loadOrder(orderId);
  if (!order) return;
  await send([
    {
      key: replacementOrderId
        ? "BUYER_LOSS_REPLACED"
        : // Colis d'une autre ville : le transport déjà effectué n'est pas rendu.
          order.handover?.shipment
          ? "BUYER_LOSS_REFUNDED_ITEM"
          : "BUYER_LOSS_REFUNDED",
      userId: order.buyerId,
      category: "delivery",
      priority: "high",
      href: `/orders/${replacementOrderId ?? order.id}`,
      data: { orderId: replacementOrderId ?? order.id },
      dedupeKey: `loss-buyer:${claim.id}:${order.buyerId}`,
      groupKey: `order-${order.id}`,
      email: true,
      vars: (locale) => ({ product: order.product.title, reason: lossLabel(claim.type, locale) }),
    },
  ]);
}

/** La boutique du colis perdu est payée malgré tout. */
export async function notifyLossSeller(orderId: string, claim: { id: string; type: string }) {
  const order = await loadOrder(orderId);
  if (!order?.shop.ownerUserId) return;
  await send([
    {
      key: "SELLER_LOSS_SETTLED",
      userId: order.shop.ownerUserId,
      category: "orders",
      priority: "high",
      href: "/shops/orders",
      data: { orderId: order.id },
      dedupeKey: `loss-seller:${claim.id}`,
      groupKey: `order-${order.id}`,
      email: true,
      vars: (locale) => ({ product: order.product.title, reason: lossLabel(claim.type, locale) }),
    },
  ]);
}

// ─── Incident ────────────────────────────────────────────────────

/** Le colis lui-même est en cause : Kwetu Shop est alertée, pas seulement la société. */
export const PARCEL_INCIDENTS: ReadonlySet<string> = new Set(["MISSING_PARCEL", "PACKAGE_DAMAGED"]);

/** Colis manquant ou abîmé : une alerte par colis et par motif à l'équipe Kwetu Shop. */
export async function notifyPlatformParcelIncident(orderId: string, type: string) {
  if (!PARCEL_INCIDENTS.has(type)) return;
  const [order, team] = await Promise.all([loadOrder(orderId), platformUserIds()]);
  if (!order) return;
  await send(
    [...new Set(team)].map((userId) => ({
      key: "PLATFORM_PARCEL_INCIDENT" as const,
      userId,
      category: "delivery" as const,
      priority: "high" as const,
      href: `/orders/${order.id}`,
      data: { orderId: order.id },
      dedupeKey: `incident-team:${order.id}:${type}:${userId}`,
      groupKey: "delivery-incident",
      email: true,
      vars: (locale: UserLocale) => ({
        courier: courierName(order.courier),
        product: order.product.title,
        shop: order.shop.name,
        reason: incidentLabel(type, locale),
      }),
    })),
  );
}

/** Incident signalé par le livreur : boutique et partenaire prévenus ; client et Kwetu Shop aussi si le colis est en cause. */
export async function notifyDeliveryIncident(
  orderId: string,
  incident: { id: string; type: string },
) {
  const order = await loadOrder(orderId);
  if (!order) return;
  if (order.shop.ownerUserId) {
    await send([
      {
        key: "SHOP_DELIVERY_INCIDENT",
        userId: order.shop.ownerUserId,
        category: "orders",
        priority: "high",
        href: "/shops/orders",
        data: { orderId: order.id },
        dedupeKey: `incident:${incident.id}:shop`,
        groupKey: `order-${order.id}`,
        vars: (locale) => ({
          courier: courierName(order.courier),
          product: order.product.title,
          reason: incidentLabel(incident.type, locale),
        }),
      },
    ]);
  }
  await notifyPartner(order, order.courier, "PARTNER_INCIDENT", {
    suffix: incident.id,
    incidentType: incident.type,
  });
  if (!PARCEL_INCIDENTS.has(incident.type)) return;
  await send([
    {
      key: "BUYER_PARCEL_INCIDENT",
      userId: order.buyerId,
      category: "delivery",
      priority: "high",
      href: `/orders/${order.id}`,
      data: { orderId: order.id },
      dedupeKey: `incident-buyer:${order.id}:${incident.type}`,
      groupKey: `order-${order.id}`,
      email: true,
      vars: (locale) => ({
        courier: courierName(order.courier),
        product: order.product.title,
        reason: incidentLabel(incident.type, locale),
      }),
    },
  ]);
  await notifyPlatformParcelIncident(order.id, incident.type);
}

// ─── Partenaire de livraison ─────────────────────────────────────

export type PartnerNotice = Extract<OrderNotice, `PARTNER_${string}`>;

/** Étapes courantes : sans insister (heures calmes, limite du jour). */
const ROUTINE: ReadonlySet<PartnerNotice> = new Set([
  "PARTNER_PICKED_UP",
  "PARTNER_IN_TRANSIT",
]);

/**
 * Responsables du partenaire dont dépend le livreur. Aucun nom ni adresse de
 * client : seulement le livreur, l'article et la boutique.
 */
export async function notifyPartner(
  orderOrId: NoticeOrder | string,
  courierInput: NoticeOrder["courier"] | undefined,
  key: PartnerNotice,
  opts: { suffix?: string; incidentType?: string } = {},
) {
  const order = typeof orderOrId === "string" ? await loadOrder(orderOrId) : orderOrId;
  const courier = courierInput ?? order?.courier;
  if (!order || !courier?.companyId) return;
  const companyId = courier.companyId;
  const members = await companyUserIds(companyId);
  await send(
    members
      // Un responsable qui livre lui-même reçoit déjà l'alerte de livreur.
      .filter((userId) => userId !== courier.userId)
      .map((userId) => ({
        key,
        userId,
        category: "delivery" as const,
        priority: ROUTINE.has(key) ? ("normal" as const) : ("high" as const),
        href: `/partner?id=${companyId}`,
        data: { orderId: order.id, companyId },
        dedupeKey: `partner:${order.id}:${key}${opts.suffix ? `:${opts.suffix}` : ""}:${userId}`,
        groupKey: `partner-order-${order.id}`,
        vars: (locale: UserLocale) => ({
          courier: courierName(courier),
          product: order.product.title,
          shop: order.shop.name,
          reason: opts.incidentType ? incidentLabel(opts.incidentType, locale) : "",
        }),
      })),
  );
}

/** Nouvelle demande d'annulation : l'équipe Kwetu Shop décide. */
export async function notifyCancelRequest(requestId: string, orderId: string, reason: string) {
  const [order, team] = await Promise.all([loadOrder(orderId), platformUserIds()]);
  if (!order) return;
  await send(
    [...new Set(team)].map((userId) => ({
      key: "PLATFORM_CANCEL_REQUEST" as const,
      userId,
      category: "orders" as const,
      priority: "high" as const,
      href: "/shops/admin/transactions?type=request",
      data: { orderId: order.id, requestId },
      dedupeKey: `cancel-request:${requestId}:${userId}`,
      groupKey: "cancel-request",
      email: true,
      vars: () => ({ product: order.product.title, shop: order.shop.name, reason: reason.slice(0, 140) }),
    })),
  );
}

/** Décision rendue : la personne qui a demandé, et le livreur s'il doit rapporter le colis. */
export async function notifyCancelDecision(input: {
  requestId: string;
  orderId: string;
  requesterId: string;
  accepted: boolean;
  note: string;
  /** Le livreur a encore le colis. */
  courierUserId?: string | null;
}) {
  const order = await loadOrder(input.orderId);
  if (!order) return;
  const vars = () => ({ product: order.product.title, shop: order.shop.name, reason: input.note.slice(0, 140) });
  await send([
    {
      key: input.accepted ? ("CANCEL_REQUEST_ACCEPTED" as const) : ("CANCEL_REQUEST_REJECTED" as const),
      userId: input.requesterId,
      category: "orders" as const,
      priority: "high" as const,
      href: `/orders/${order.id}`,
      data: { orderId: order.id },
      dedupeKey: `cancel-decision:${input.requestId}`,
      email: true,
      vars,
    },
    ...(input.courierUserId
      ? [
          {
            key: "COURIER_CANCEL_RETURN" as const,
            userId: input.courierUserId,
            category: "delivery" as const,
            priority: "critical" as const,
            href: "/courier",
            data: { orderId: order.id },
            dedupeKey: `cancel-return:${input.requestId}`,
            vars,
          },
        ]
      : []),
  ]);
}
