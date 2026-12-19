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
import { enqueueNotificationSafe, type NotificationInput } from "@/lib/notify/engine";
import type { CancelReasonCode } from "@/lib/order-cancel";
import {
  cancelReasonLabel,
  renderOrderNotice,
  type OrderNotice,
  type OrderNoticeVars,
} from "@/lib/notify/order-notice-text";
import { prisma, withDbRetry } from "@/lib/prisma";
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
        product: { select: { title: true } },
        shop: { select: { name: true, ownerUserId: true } },
        courierId: true,
        courier: {
          select: { id: true, name: true, firstName: true, userId: true, companyId: true },
        },
      },
    }),
  );
}

type NoticeOrder = NonNullable<Awaited<ReturnType<typeof loadOrder>>>;

async function localeOf(userIds: string[]) {
  const users = await withDbRetry(() =>
    prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, locale: true } }),
  );
  const map = new Map(users.map((user) => [user.id, normalizeUserLocale(user.locale)]));
  return (userId: string): UserLocale => map.get(userId) ?? "fr";
}

type Send = {
  key: OrderNotice;
  userId: string;
  dedupeKey: string;
  vars: (locale: UserLocale) => OrderNoticeVars;
} & Pick<NotificationInput, "category" | "priority" | "href" | "data" | "groupKey">;

async function send(list: Send[]) {
  if (!list.length) return;
  const locale = await localeOf([...new Set(list.map((item) => item.userId))]);
  for (const { key, vars, ...rest } of list) {
    const lang = locale(rest.userId);
    await enqueueNotificationSafe({
      ...rest,
      eventType: key,
      ...renderOrderNotice(key, vars(lang), lang),
    });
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

// ─── Incident ────────────────────────────────────────────────────

/** Incident signalé par le livreur : boutique et partenaire prévenus. */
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
  const members = await withDbRetry(() =>
    prisma.courierCompanyMember.findMany({ where: { companyId }, select: { userId: true } }),
  );
  await send(
    members
      // Un responsable qui livre lui-même reçoit déjà l'alerte de livreur.
      .filter((member) => member.userId !== courier.userId)
      .map((member) => ({
        key,
        userId: member.userId,
        category: "delivery" as const,
        priority: ROUTINE.has(key) ? ("normal" as const) : ("high" as const),
        href: `/partner?id=${companyId}`,
        data: { orderId: order.id, companyId },
        dedupeKey: `partner:${order.id}:${key}${opts.suffix ? `:${opts.suffix}` : ""}:${member.userId}`,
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
