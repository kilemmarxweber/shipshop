/**
 * Colis perdu ou abîmé entre les mains d'une société de livraison. Règles
 * validées par le responsable Kuetu Shop :
 * - la société valide la perte, Kuetu Shop est informé ; 24 h plus tard son
 *   portefeuille est débité, ou une facture lui est adressée s'il est vide ;
 * - la boutique est payée pour le colis perdu ; le même article est racheté
 *   au prix de la commande initiale : à la même boutique, sinon à une autre
 *   qui ne le vend pas plus cher (elle n'a pas à vendre à perte) ;
 * - la société garde les frais de livraison et livre elle-même le
 *   remplacement, ou les laisse à la société à qui elle cède la course ;
 * - article introuvable : l'acheteur est remboursé de tout, la société paie,
 *   part Kuetu Shop sur la course comprise ;
 * - colis d'une autre ville : la société ne paie pas le transport, mais le même
 *   article repart sans que l'acheteur le repaie (un article qu'il ajoute est
 *   une autre commande, avec son propre transport) ;
 * - facture impayée après quelques jours : Kuetu Shop peut la payer et suspend
 *   la société, qui revient en remboursant le tout avec 50 % d'amende.
 */
import { randomUUID } from "node:crypto";
import type { LossClaim, Prisma } from "@/generated/prisma/client";
import { releaseEscrowToSeller } from "@/lib/checkout";
import { balanceIn, lockCompany } from "@/lib/company-wallet/ledger";
import { findBestCourier } from "@/lib/courier-match";
import { attachOrderToMission, followCourierChange } from "@/lib/delivery/mission";
import { buildHandoverQrPayload } from "@/lib/handover";
import { assertChipShopOwner } from "@/lib/kyc";
import { notifyCourierJob, notifyOrderEvent } from "@/lib/messaging/notify";
import { formatMoney, parseCurrency, shopFxRates, walletCents } from "@/lib/money";
import {
  notifyCourierRemoved,
  notifyLossBuyer,
  notifyLossDeclared,
  notifyLossSeller,
  platformUserIds,
  sendImportant,
} from "@/lib/notify/order-notices";
import { lockWallet } from "@/lib/payments/ledger";
import { lockShipment, onParcelLost } from "@/lib/shipments/money";
import { notifyShipment } from "@/lib/shipments/notices";
import { openFreeRun } from "@/lib/shipments/plan";
import { loadFeeRates, orderRateDate, shippingFeeCents } from "@/lib/platform-fees";
import { creditTreasury, debitTreasury, ensureTreasury } from "@/lib/platform-ledger";
import { PeopleError } from "@/lib/people/partners";
import { OPEN_SHOP } from "@/lib/shop-open";
import { prisma, withDbRetry } from "@/lib/prisma";
import { createShopHandover, maybeCompleteShopHandover } from "@/lib/shop-handover";
import { applyBucketDelta } from "@/lib/wallet-buckets";
import { variantKey } from "@/lib/shipdeal-preorder/variant";
import { takeStock } from "@/lib/variants/variants.server";
import { expireDueLots, takeFromLots } from "@/lib/lots/lots.server";

type Tx = Prisma.TransactionClient;

export class LossError extends PeopleError {
  constructor(message: string, status = 409) {
    super(message, status, "LOSS");
  }
}

/** Délai entre la déclaration et le débit. */
export function lossDelayMs() {
  const hours = Number(process.env.DELIVERY_LOSS_DELAY_HOURS);
  return (Number.isFinite(hours) && hours >= 0 ? hours : 24) * 3_600_000;
}

/** Délai laissé à la société avant que Kuetu Shop puisse payer à sa place. */
export function lossInvoiceDelayMs() {
  const days = Number(process.env.DELIVERY_LOSS_INVOICE_DAYS);
  return (Number.isFinite(days) && days >= 0 ? days : 7) * 86_400_000;
}

export const LOSS_PENALTY_PERCENT = 50;
export const LOSS_SUSPENSION_REASON = "Facture de colis perdu impayée";
const penaltyOf = (cents: number) => Math.round((cents * LOSS_PENALTY_PERCENT) / 100);

/** Factures avancées par Kuetu Shop et pas encore remboursées. */
const unpaidAdvance = { paidBy: "PLATFORM", repaidAt: null } as const;

export const LOSS_TYPES = ["LOST", "DAMAGED"] as const;
const OPEN = ["NOTIFIED", "INVOICED"];

const ORDER_INCLUDE = {
  product: true,
  shop: true,
  courier: { select: { id: true, name: true, companyId: true } },
  handover: {
    select: {
      shipment: {
        select: {
          id: true,
          fromCityId: true,
          toCityId: true,
          kind: true,
          preferredMode: true,
          partnerId: true,
          lead: { select: { partnerId: true } },
        },
      },
    },
  },
  supportRefund: { select: { id: true } },
  lossClaim: { select: { id: true } },
  replacesClaim: { select: { id: true } },
} satisfies Prisma.OrderInclude;

type LossOrder = Prisma.OrderGetPayload<{ include: typeof ORDER_INCLUDE }>;

/**
 * Colis entre les mains de la société et pas encore remis : seuls ceux-là peuvent
 * être perdus. Soit un de ses livreurs l'a retiré, soit il est à son point de
 * retrait d'une autre ville (tant que le code du client n'a pas été vérifié).
 */
export function lossEligibleWhere(companyId: string) {
  return {
    purchaseType: "REAL_STOCK",
    escrowReleasedAt: null,
    status: { notIn: ["DELIVERED", "PICKED_UP", "CANCELLED", "REFUNDED"] },
    supportRefund: null,
    lossClaim: null,
    replacesClaim: null,
    OR: [
      {
        fulfillmentType: "DELIVERY",
        courier: { companyId },
        courierPickedUpAt: { not: null },
        returnedAt: null,
        NOT: { handover: { shipment: { isNot: null } } },
      },
      {
        handover: { shipment: { status: "AT_PARTNER", partner: { companyId } } },
        pickupReceipt: { scannedAt: null },
      },
    ],
  } satisfies Prisma.OrderWhereInput;
}

const normalize = (value: string) =>
  value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/g, " ").trim();

/**
 * Article de remplacement : le même produit s'il reste du stock, sinon le
 * moins cher de même titre et de même catégorie dans une autre boutique de la
 * ville, avec la même couleur, la même taille et la même monnaie, et sans
 * dépasser le prix de la commande initiale.
 */
async function findReplacement(tx: Tx, order: LossOrder) {
  const quantity = Math.max(1, order.quantity);
  // Article à variantes : la variante commandée doit avoir le stock.
  const key = variantKey(order.optionColor, order.optionSize);
  const variantStock: Prisma.ProductWhereInput = {
    OR: [
      { variants: { none: {} } },
      ...(key ? [{ variants: { some: { variantKey: key, quantity: { gte: quantity } } } }] : []),
    ],
  };
  const available = {
    status: "ACTIVE" as const,
    quantity: { gte: quantity },
    shop: { isActive: true },
    AND: [variantStock],
  };
  const same = await tx.product.findFirst({ where: { id: order.productId, ...available }, include: { shop: true } });
  if (same) return same;
  if (!order.shop.cityId) return null;
  const others = await tx.product.findMany({
    where: {
      ...available,
      shopId: { not: order.shopId },
      shop: { ...OPEN_SHOP, cityId: order.shop.cityId, NOT: { ownerUserId: order.buyerId } },
      category: order.product.category,
      currency: order.product.currency,
      priceCents: { lte: Math.floor(order.productCents / quantity) },
    },
    include: { shop: true },
    orderBy: [{ priceCents: "asc" }, { createdAt: "asc" }],
    take: 500,
  });
  const title = normalize(order.product.title);
  const offers = (list: string[], wanted: string | null) =>
    !wanted || list.some((item) => normalize(item) === normalize(wanted));
  return (
    others.find(
      (product) =>
        normalize(product.title) === title &&
        offers(product.colors, order.optionColor) &&
        offers(product.sizes, order.optionSize),
    ) ?? null
  );
}

/** À la charge de la société : le prix payé par le client, plus la part Kuetu Shop sur la course si tout est remboursé. */
const lossCost = (order: { productCents: number }, replaced: boolean, runFeeCents: number) =>
  order.productCents + (replaced ? 0 : runFeeCents);

/** Part Kuetu Shop sur la course, due même quand tout est remboursé. */
async function runFee(order: LossOrder) {
  if (order.shippingCents <= 0) return 0;
  const settings = (await loadFeeRates())(orderRateDate(order));
  return shippingFeeCents(
    order.shippingCents,
    parseCurrency(order.product.currency),
    shopFxRates(order.shop),
    settings.shippingFeeBps,
  );
}

async function companyUserIds(companyId: string) {
  const members = await withDbRetry(() =>
    prisma.courierCompanyMember.findMany({ where: { companyId }, select: { userId: true } }),
  );
  return members.map((member) => member.userId);
}

/** Société et équipe Kuetu Shop : cloche, push et e-mail, une fois par événement. */
const notify = (userIds: string[], key: string, title: string, body: string, href: string) =>
  sendImportant(userIds, {
    eventType: "DELIVERY_LOSS",
    category: "delivery",
    priority: "high",
    title,
    body,
    href,
    dedupeKey: key,
    groupKey: "delivery-loss",
  });

/** Course de remplacement : mêmes alertes qu'une commande payée. */
async function announceRun(orderId: string) {
  const order = await withDbRetry(() => prisma.order.findUnique({ where: { id: orderId }, select: { courierId: true } }));
  // Sans livreur, la relance automatique préviendra quand elle en trouve un.
  if (!order?.courierId) return;
  await Promise.allSettled([notifyCourierJob(orderId), notifyOrderEvent(orderId, "COURIER_ASSIGNED")]);
}

/** Nouvel envoi vers une autre ville : la boutique le prépare, le partenaire refait la course. */
async function announceFreeRun(orderId: string) {
  const shipment = await withDbRetry(() =>
    prisma.shipment.findFirst({
      where: { handover: { orders: { some: { id: orderId } } } },
      select: { id: true, partnerId: true },
    }),
  );
  if (!shipment) return;
  if (!shipment.partnerId) return notifyShipment(shipment.id, "FREE_RUN_SHOP_TEAM", "1");
  await notifyShipment(shipment.id, "FREE_RUN_SHOP", "1");
  await notifyShipment(shipment.id, "FREE_RUN_PARTNER", "1");
}

/** Une alerte ratée n'annule pas un dossier déjà enregistré. */
const quiet = (label: string, work: Promise<unknown>) => work.catch((error) => console.error("[loss]", label, error));

export async function declareLoss(input: {
  userId: string;
  companyId: string;
  orderId: string;
  type: (typeof LOSS_TYPES)[number];
  note: string;
}) {
  // « La société qui valide les pertes » : un membre de la société, pas un tiers.
  const member = await withDbRetry(() =>
    prisma.courierCompanyMember.findUnique({
      where: { companyId_userId: { companyId: input.companyId, userId: input.userId } },
      select: { id: true },
    }),
  );
  if (!member) throw new LossError("Seule la société de livraison peut déclarer la perte", 403);
  const rates = await loadFeeRates();
  /** Colis d'une autre ville qui sera renvoyé : la course est à refaire. */
  let rerun = false;

  const claim = await withDbRetry(() =>
    prisma.$transaction(async (tx) => {
      // Même verrou que la remise et l'annulation : l'expédition d'abord, puis la commande.
      const sent = await tx.order.findUnique({
        where: { id: input.orderId },
        select: { handover: { select: { shipment: { select: { id: true, leadId: true } } } } },
      });
      const shipment = sent?.handover?.shipment;
      if (shipment) await lockShipment(tx, shipment.leadId ?? shipment.id);
      await tx.order.updateMany({ where: { id: input.orderId }, data: { updatedAt: new Date() } });
      const order = await tx.order.findFirst({
        where: { id: input.orderId, ...lossEligibleWhere(input.companyId) },
        include: ORDER_INCLUDE,
      });
      if (!order) {
        throw new LossError(
          "Ce colis ne peut pas être déclaré : il doit être chez un de vos livreurs ou à votre point de retrait, non remis",
        );
      }
      const currency = parseCurrency(order.product.currency);
      const replacement = await findReplacement(tx, order);
      rerun = Boolean(shipment && replacement);
      const amountCents = lossCost(
        order,
        Boolean(replacement),
        shippingFeeCents(order.shippingCents, currency, shopFxRates(order.shop), rates(orderRateDate(order)).shippingFeeBps),
      );
      const created = await tx.lossClaim.create({
        data: {
          orderId: order.id,
          companyId: input.companyId,
          declaredById: input.userId,
          type: input.type,
          note: input.note.slice(0, 500),
          dueAt: new Date(Date.now() + lossDelayMs()),
          currency,
          amountCents,
        },
      });
      await tx.order.update({
        where: { id: order.id },
        data: { status: "FAILED", trackingEndedAt: order.trackingEndedAt ?? new Date() },
      });
      await tx.deliveryEvent.create({
        data: {
          orderId: order.id,
          status: "FAILED",
          note: input.type === "LOST" ? "Colis déclaré perdu par la société" : "Colis déclaré abîmé par la société",
          actorUserId: input.userId,
        },
      });
      await maybeCompleteShopHandover(tx, order.handoverId);
      if (shipment) {
        await onParcelLost(tx, { shipmentId: shipment.id, actorUserId: input.userId, note: order.product.title });
      }
      return created;
    }),
  );

  const amount = formatMoney(claim.amountCents, claim.currency);
  await notify(
    await companyUserIds(claim.companyId),
    `loss-declared:${claim.id}`,
    "Colis perdu : débit dans 24 h",
    `${amount} seront prélevés sur le portefeuille de la société, ou facturés si le solde ne suffit pas.${
      rerun ? " Le transport n'est pas débité : la course sera à refaire sans frais." : ""
    }`,
    "/partner",
  );
  await notify(
    await platformUserIds(),
    `loss-admin:${claim.id}`,
    "Perte déclarée",
    `Une société déclare un colis ${claim.type === "LOST" ? "perdu" : "abîmé"} (${amount}).`,
    "/shops/admin/losses",
  );
  await quiet("declared", notifyLossDeclared(claim.orderId, claim));
  return claim;
}

async function refundBuyer(tx: Tx, order: LossOrder) {
  const currency = parseCurrency(order.product.currency);
  const cents = order.productCents + order.shippingCents;
  const wallet = await tx.wallet.upsert({
    where: { userId: order.buyerId },
    create: { userId: order.buyerId, balanceCents: 0, currency: "USD" },
    update: {},
  });
  await lockWallet(tx, wallet.id);
  const locked = await tx.wallet.findUniqueOrThrow({ where: { id: wallet.id } });
  await tx.wallet.update({ where: { id: locked.id }, data: applyBucketDelta(locked, currency, cents, "BUYER") });
  await tx.walletTransaction.create({
    data: {
      walletId: locked.id,
      type: "REFUND",
      amountCents: cents,
      currency,
      balanceAfterCents: walletCents(locked, currency) + cents,
      provider: "INTERNAL",
      status: "SUCCESS",
      // Pas « REF- » : la boutique doit encore être payée pour le colis perdu.
      reference: `LOSS-${order.id.slice(0, 8)}`,
      metadata: { orderId: order.id, productRefund: order.productCents, shippingRefund: order.shippingCents, fee: 0 },
    },
  });
  await tx.order.update({ where: { id: order.id }, data: { status: "REFUNDED" } });
  await tx.deliveryEvent.create({
    data: {
      orderId: order.id,
      status: "REFUNDED",
      note: order.handover?.shipment
        ? "Article introuvable : il vous est remboursé, sans le transport déjà effectué"
        : "Article introuvable : vous êtes remboursé en entier",
    },
  });
}

type Replacement = NonNullable<Awaited<ReturnType<typeof findReplacement>>>;

type SentShipment = NonNullable<NonNullable<LossOrder["handover"]>["shipment"]>;

/**
 * Colis du nouvel envoi vers une autre ville. Les articles perdus d'un même
 * colis repartent ensemble tant que la boutique n'a pas expédié.
 */
async function freeRunHandover(tx: Tx, order: LossOrder, shopId: string, sent: SentShipment, companyId: string | null) {
  const open = await tx.shopHandover.findFirst({
    where: {
      shopId,
      shipment: { status: "READY" },
      orders: { some: { replacesClaim: { order: { handoverId: order.handoverId } } } },
    },
  });
  if (open) return open;
  const handover = await createShopHandover(tx, order.buyerId, shopId);
  // La société qui a perdu le colis refait la course. Suspendue ou partie : une autre au départ.
  const partnerId = sent.lead?.partnerId ?? sent.partnerId;
  const partner =
    companyId && partnerId
      ? await tx.destinationPartner.findFirst({
          where: { id: partnerId, companyId, isActive: true, company: { isActive: true, endedAt: null } },
          select: { id: true },
        })
      : null;
  await openFreeRun(tx, {
    handoverId: handover.id,
    shopId,
    buyerId: order.buyerId,
    from: sent,
    partnerId: partner?.id ?? null,
  });
  return handover;
}

/** Nouvelle commande, payée par la société ; l'acheteur garde son paiement d'origine. */
async function createReplacementOrder(
  tx: Tx,
  order: LossOrder,
  claim: LossClaim,
  product: Replacement,
  courier: Awaited<ReturnType<typeof findBestCourier>> | null,
  deliveryCompanyId: string | null,
) {
  const quantity = Math.max(1, order.quantity);
  // Prix de la commande initiale, même si la boutique a changé le sien depuis.
  const { productCents } = order;
  const sameShop = product.shopId === order.shopId;
  // Suivi par lot : jamais une unité périmée en remplacement.
  if (product.lotTracking) await expireDueLots(tx, product.id);
  const taken = await takeStock(tx, {
    productId: product.id,
    optionColor: order.optionColor,
    optionSize: order.optionSize,
    quantity,
  });
  if (taken !== "ok") throw new LossError("Stock parti entre-temps, nouvel essai");
  await tx.product.updateMany({ where: { id: product.id, quantity: { lte: 0 } }, data: { status: "SOLD" } });

  // Autre ville : ni livreur ni course locale, et le transport ne se repaie pas.
  const sent = order.handover?.shipment;
  const shippingCents = sent ? 0 : order.shippingCents;
  const handover = sent
    ? await freeRunHandover(tx, order, product.shopId, sent, deliveryCompanyId)
    : await createShopHandover(tx, order.buyerId, product.shopId);
  const status = courier ? ("ASSIGNED" as const) : ("PAID" as const);
  const created = await tx.order.create({
    data: {
      buyerId: order.buyerId,
      shopId: product.shopId,
      productId: product.id,
      productCents,
      quantity,
      shippingCents,
      totalCents: productCents + shippingCents,
      amountCents: productCents + shippingCents,
      fulfillmentType: "DELIVERY",
      deliveryCity: order.deliveryCity,
      deliveryCityId: order.deliveryCityId,
      deliveryAddress: order.deliveryAddress,
      deliveryCommune: order.deliveryCommune,
      deliveryQuartier: order.deliveryQuartier,
      deliveryAvenue: order.deliveryAvenue,
      deliveryParcelle: order.deliveryParcelle,
      deliveryLat: order.deliveryLat,
      deliveryLng: order.deliveryLng,
      contactPhone: order.contactPhone,
      optionColor: order.optionColor,
      optionSize: order.optionSize,
      handoverId: handover.id,
      zoneId: order.zoneId,
      courierId: courier?.courier.id ?? null,
      // Payé par Kuetu Shop : la société est suspendue, une autre livrera.
      deliveryCompanyId: sent ? null : deliveryCompanyId,
      distanceKm: sameShop ? order.distanceKm : null,
      courierDistanceKm: courier?.eta.distanceKm ?? null,
      etaMinutes: courier?.eta.etaMinutes ?? null,
      etaAt: courier?.eta.etaAt ?? null,
      deliveryStage: courier ? "ASSIGNED" : null,
      status,
      paidAt: new Date(),
    },
  });
  if (product.lotTracking) {
    await takeFromLots(tx, {
      productId: product.id,
      orderId: created.id,
      optionColor: order.optionColor,
      optionSize: order.optionSize,
      quantity,
    });
  }
  if (!sent) {
    await attachOrderToMission(tx, {
      orderId: created.id,
      mission: {
        id: randomUUID(),
        cityId: order.deliveryCityId,
        stops: [{ shopId: product.shopId, name: product.shop.name, lat: product.shop.lat, lng: product.shop.lng }],
        distanceKm: created.distanceKm,
        etaMinutes: created.etaMinutes,
      },
      buyerId: order.buyerId,
      courier: courier ? { id: courier.courier.id, name: courier.courier.name } : null,
      feeCents: order.shippingCents,
      currency: parseCurrency(product.currency),
    });
  }
  const code = `${handover.code}-${created.id.slice(-4).toUpperCase()}`;
  await tx.pickupReceipt.create({
    data: {
      orderId: created.id,
      code,
      qrPayload: buildHandoverQrPayload({ orderId: created.id, code, shopId: product.shopId }),
    },
  });
  await tx.deliveryEvent.create({
    data: {
      orderId: created.id,
      status,
      note: sent ? "Remplacement d'un colis perdu : ni article ni transport à payer" : "Remplacement d'un colis perdu : rien à payer",
    },
  });
  return created;
}

export type SettleResult = "REPLACED" | "REFUNDED" | "INVOICED" | "SKIPPED";

/**
 * Règle un dossier : débit du portefeuille (ou facture), puis remplacement ou
 * remboursement. `payment` : Kuetu Shop confirme que la facture est payée, ou la
 * paie lui-même et suspend la société.
 */
export async function settleLoss(
  claimId: string,
  payment?: { reference: string } | { platform: true },
): Promise<SettleResult> {
  const invoicePayment = payment && "reference" in payment ? payment : null;
  const advance = Boolean(payment && "platform" in payment);
  const found = await withDbRetry(() =>
    prisma.lossClaim.findUnique({
      where: { id: claimId },
      include: { order: { include: ORDER_INCLUDE } },
    }),
  );
  if (!found || !OPEN.includes(found.status)) return "SKIPPED";
  if (
    advance &&
    (found.status !== "INVOICED" || !found.invoicedAt || found.invoicedAt.getTime() + lossInvoiceDelayMs() > Date.now())
  ) {
    throw new LossError("Kuetu Shop ne peut payer qu'une facture restée impayée après le délai");
  }

  // Le livreur est cherché hors transaction.
  const preview = found.buyerRefundedAt ? null : await withDbRetry(() => findReplacement(prisma, found.order));
  const courier =
    preview && !found.order.handover?.shipment && found.order.deliveryLat != null && found.order.deliveryLng != null
      ? await findBestCourier({
          destLat: found.order.deliveryLat,
          destLng: found.order.deliveryLng,
          commune: found.order.deliveryCommune,
          shopId: preview.shopId,
          zoneId: found.order.zoneId,
          companyId: advance ? null : found.companyId,
        })
      : null;
  const fee = await runFee(found.order);

  const outcome = await withDbRetry(() =>
    prisma.$transaction(async (tx) => {
      const claimed = await tx.lossClaim.updateMany({
        where: { id: claimId, status: found.status, updatedAt: found.updatedAt },
        data: { updatedAt: new Date() },
      });
      if (claimed.count !== 1) return null;
      await lockCompany(tx, found.companyId);
      const claim = await tx.lossClaim.findUniqueOrThrow({ where: { id: claimId } });
      const order = await tx.order.findUniqueOrThrow({ where: { id: claim.orderId }, include: ORDER_INCLUDE });
      const currency = parseCurrency(claim.currency);
      // Un acheteur déjà remboursé le reste : on ne rachète plus.
      const replacement = claim.buyerRefundedAt ? null : await findReplacement(tx, order);
      const cost = lossCost(order, Boolean(replacement), fee);
      // Article introuvable : l'acheteur n'attend pas le paiement de la société.
      let buyerRefundedAt = claim.buyerRefundedAt;
      if (!replacement && !buyerRefundedAt) {
        await refundBuyer(tx, order);
        buyerRefundedAt = new Date();
      }

      // Facture payée hors application : l'article a pu devenir introuvable depuis.
      const invoiceCovers = Boolean(invoicePayment) && claim.status === "INVOICED" && cost <= claim.amountCents;
      const fromWallet = !invoiceCovers && (await balanceIn(tx, claim.companyId, currency)) >= cost;
      const byPlatform = advance && !fromWallet;
      if (!invoiceCovers && !fromWallet && !byPlatform) {
        const newInvoice = claim.status !== "INVOICED" || claim.amountCents !== cost;
        await tx.lossClaim.update({
          where: { id: claim.id },
          data: {
            status: "INVOICED",
            amountCents: cost,
            buyerRefundedAt,
            invoicedAt: newInvoice ? new Date() : claim.invoicedAt,
            invoiceNumber: claim.invoiceNumber ?? `PERTE-${claim.id.slice(-8).toUpperCase()}`,
          },
        });
        // Remboursé sans attendre la société : il doit le savoir tout de suite.
        const refundedNow = Boolean(buyerRefundedAt && !claim.buyerRefundedAt);
        return { result: "INVOICED" as const, cost, newInvoice, refundedNow, replacementOrderId: null, order, claim };
      }
      if (fromWallet) {
        await tx.courierCompanyEntry.create({
          data: {
            companyId: claim.companyId,
            kind: "LOSS_CHARGE",
            amountCents: -cost,
            currency,
            orderId: claim.orderId,
          },
        });
      }

      if (byPlatform) {
        await debitTreasury(tx, {
          amountCents: cost,
          currency,
          action: "LOSS_ADVANCE",
          detail: { claimId: claim.id, companyId: claim.companyId },
        });
        await tx.courierCompany.updateMany({
          where: { id: claim.companyId, suspendedAt: null },
          data: { isActive: false, suspendedAt: new Date(), statusReason: LOSS_SUSPENSION_REASON },
        });
      }

      // La boutique est payée pour le colis perdu, commission Kuetu Shop prise.
      await releaseEscrowToSeller(tx, order.id);
      let replacementOrderId: string | null = null;
      if (replacement) {
        const created = await createReplacementOrder(
          tx,
          order,
          claim,
          replacement,
          preview?.id === replacement.id ? courier : null,
          byPlatform ? null : claim.companyId,
        );
        replacementOrderId = created.id;
      } else if (fee > 0) {
        await creditTreasury(tx, {
          amountCents: fee,
          currency,
          kind: "SHIPPING",
          orderId: order.id,
          shopId: order.shopId,
          courierId: order.courierId,
          fx: shopFxRates(order.shop),
          grossFeeCents: fee,
          providerCostCents: 0,
          partnerShareCents: 0,
        });
      }
      const result = replacement ? ("REPLACED" as const) : ("REFUNDED" as const);
      await tx.lossClaim.update({
        where: { id: claim.id },
        data: {
          status: result,
          amountCents: cost,
          buyerRefundedAt,
          replacementOrderId,
          paidBy: fromWallet ? "WALLET" : byPlatform ? "PLATFORM" : "INVOICE",
          paymentReference: invoiceCovers ? invoicePayment!.reference : null,
          settledAt: new Date(),
        },
      });
      return { result, cost, newInvoice: false, refundedNow: false, byPlatform, replacementOrderId, order, claim };
    }),
  );
  if (!outcome) return "SKIPPED";
  if ("byPlatform" in outcome && outcome.byPlatform) {
    await notify(
      await companyUserIds(outcome.claim.companyId),
      `loss-suspended:${claimId}`,
      "Société suspendue",
      `Kuetu Shop a payé votre facture de ${formatMoney(outcome.cost, outcome.claim.currency)}. Pour reprendre : ${formatMoney(outcome.cost + penaltyOf(outcome.cost), outcome.claim.currency)}, amende de ${LOSS_PENALTY_PERCENT} % comprise.`,
      "/partner",
    );
  }

  const amount = formatMoney(outcome.cost, outcome.claim.currency);
  const company = await companyUserIds(outcome.claim.companyId);
  const admins = await platformUserIds();
  if (outcome.result === "INVOICED") {
    if (outcome.newInvoice) {
      await notify(
        [...company, ...admins],
        `loss-invoice:${claimId}:${outcome.cost}`,
        "Facture de perte à payer",
        `Solde insuffisant : facture de ${amount} pour le colis perdu.`,
        "/partner",
      );
    }
    if (outcome.refundedNow) await quiet("refunded", notifyLossBuyer(outcome.order.id, outcome.claim, null));
  } else {
    await notify(
      [...company, ...admins],
      `loss-settled:${claimId}`,
      outcome.result === "REPLACED" ? "Colis perdu : article racheté" : "Colis perdu : acheteur remboursé",
      `${amount} à la charge de la société.`,
      "/partner",
    );
    const { order, claim, replacementOrderId } = outcome;
    await quiet("buyer", notifyLossBuyer(order.id, claim, replacementOrderId));
    await quiet("seller", notifyLossSeller(order.id, claim));
    if (replacementOrderId) {
      // Le vendeur prépare le nouvel article, le livreur vient le chercher.
      const { notifyShopNewOrder } = await import("@/lib/delivery/service");
      await quiet("replacement shop", notifyShopNewOrder(replacementOrderId));
      await quiet("replacement run", announceRun(replacementOrderId));
      if (order.handover?.shipment) await quiet("free run", announceFreeRun(replacementOrderId));
    }
  }
  return outcome.result;
}

/** Dossiers échus, et factures que le portefeuille peut désormais couvrir. */
export async function runLossJob(now = new Date()) {
  const due = await withDbRetry(() =>
    prisma.lossClaim.findMany({
      where: { status: { in: OPEN }, dueAt: { lte: now } },
      orderBy: { dueAt: "asc" },
      select: { id: true },
      take: 100,
    }),
  );
  const summary = { checked: due.length, replaced: 0, refunded: 0, invoiced: 0, failed: 0 };
  for (const { id } of due) {
    try {
      const result = await settleLoss(id);
      if (result === "REPLACED") summary.replaced += 1;
      else if (result === "REFUNDED") summary.refunded += 1;
      else if (result === "INVOICED") summary.invoiced += 1;
    } catch (error) {
      summary.failed += 1;
      console.error("[loss]", id, error);
    }
  }
  return summary;
}

/** La société confie le remplacement à une autre, qui touchera la course. */
export async function cedeReplacement(input: {
  userId: string;
  companyId: string;
  claimId: string;
  targetCompanyId: string;
}) {
  const [member, claim] = await Promise.all([
    withDbRetry(() =>
      prisma.courierCompanyMember.findUnique({
        where: { companyId_userId: { companyId: input.companyId, userId: input.userId } },
        select: { id: true },
      }),
    ),
    withDbRetry(() =>
      prisma.lossClaim.findFirst({
        where: { id: input.claimId, companyId: input.companyId },
        include: { replacementOrder: true },
      }),
    ),
  ]);
  if (!member) throw new LossError("Accès refusé", 403);
  const order = claim?.replacementOrder;
  if (!claim || !order) throw new LossError("Aucun remplacement à céder", 404);
  if (order.courierPickedUpAt || !["PAID", "ASSIGNED", "FULFILLING"].includes(order.status)) {
    throw new LossError("Le colis est déjà parti : il ne peut plus être cédé");
  }
  if (input.targetCompanyId === input.companyId || order.deliveryCompanyId !== input.companyId) {
    throw new LossError("Cette course ne peut pas être cédée");
  }
  if (order.deliveryLat == null || order.deliveryLng == null) throw new LossError("Adresse sans position");
  const best = await findBestCourier({
    destLat: order.deliveryLat,
    destLng: order.deliveryLng,
    commune: order.deliveryCommune,
    shopId: order.shopId,
    zoneId: order.zoneId,
    companyId: input.targetCompanyId,
  });
  if (!best) throw new LossError("Cette société n'a aucun livreur disponible");

  await withDbRetry(() =>
    prisma.$transaction(async (tx) => {
      const status = order.status === "FULFILLING" ? ("FULFILLING" as const) : ("ASSIGNED" as const);
      const moved = await tx.order.updateMany({
        where: { id: order.id, updatedAt: order.updatedAt },
        data: {
          deliveryCompanyId: input.targetCompanyId,
          courierId: best.courier.id,
          status,
          deliveryStage: "ASSIGNED",
          deliveryStageAt: new Date(),
          courierAcceptedAt: null,
          courierDistanceKm: best.eta.distanceKm,
          etaMinutes: best.eta.etaMinutes,
          etaAt: best.eta.etaAt,
        },
      });
      if (moved.count !== 1) throw new LossError("La course a changé, réessayez");
      await followCourierChange(
        tx,
        order,
        best.courier,
        { courierDistanceKm: best.eta.distanceKm, etaMinutes: best.eta.etaMinutes, etaAt: best.eta.etaAt },
        input.userId,
      );
      await tx.lossClaim.update({ where: { id: claim.id }, data: { cededToCompanyId: input.targetCompanyId } });
      await tx.deliveryEvent.create({
        data: { orderId: order.id, status, note: "Course cédée à une autre société", actorUserId: input.userId },
      });
    }),
  );
  await notify(
    await companyUserIds(input.targetCompanyId),
    `loss-ceded:${claim.id}`,
    "Course reçue",
    "Une société vous cède la livraison d'un colis de remplacement. Les frais de livraison sont pour vous.",
    "/partner",
  );
  if (order.courierId) await quiet("ceded", notifyCourierRemoved(order.id, order.courierId, "reassigned"));
  await quiet("ceded run", announceRun(order.id));
}

const CLAIM_SELECT = {
  id: true,
  orderId: true,
  companyId: true,
  type: true,
  note: true,
  status: true,
  dueAt: true,
  currency: true,
  amountCents: true,
  replacementOrderId: true,
  invoiceNumber: true,
  invoicedAt: true,
  paidBy: true,
  paymentReference: true,
  buyerRefundedAt: true,
  cededToCompanyId: true,
  settledAt: true,
  repaidAt: true,
  penaltyCents: true,
  createdAt: true,
  company: { select: { legalName: true } },
  order: { select: { quantity: true, product: { select: { title: true } }, shop: { select: { name: true } } } },
  replacementOrder: {
    select: { status: true, courierPickedUpAt: true, deliveryCompanyId: true, shop: { select: { name: true } } },
  },
} satisfies Prisma.LossClaimSelect;

/** Dossiers d'une société, ou tous pour Kuetu Shop (`companyId` null). */
export async function listLossClaims(companyId: string | null) {
  const claims = await withDbRetry(() =>
    prisma.lossClaim.findMany({
      where: companyId ? { companyId } : {},
      orderBy: { createdAt: "desc" },
      take: 100,
      select: CLAIM_SELECT,
    }),
  );
  const limit = Date.now() - lossInvoiceDelayMs();
  return claims.map((claim) => ({
    ...claim,
    /** Facture que Kuetu Shop peut désormais payer. */
    overdue: claim.status === "INVOICED" && Boolean(claim.invoicedAt && claim.invoicedAt.getTime() <= limit),
  }));
}

/** Ce que chaque société doit à Kuetu Shop pour reprendre, par monnaie. */
export async function lossDebts(companyId: string | null) {
  const rows = await withDbRetry(() =>
    prisma.lossClaim.findMany({
      where: { ...unpaidAdvance, ...(companyId ? { companyId } : {}) },
      select: { companyId: true, currency: true, amountCents: true, company: { select: { legalName: true } } },
    }),
  );
  const debts = new Map<string, { companyId: string; company: string; currency: string; principalCents: number; penaltyCents: number }>();
  for (const row of rows) {
    const key = `${row.companyId}:${row.currency}`;
    const debt = debts.get(key) ?? {
      companyId: row.companyId,
      company: row.company.legalName,
      currency: row.currency,
      principalCents: 0,
      penaltyCents: 0,
    };
    debt.principalCents += row.amountCents;
    debt.penaltyCents += penaltyOf(row.amountCents);
    debts.set(key, debt);
  }
  return [...debts.values()].map((debt) => ({ ...debt, totalCents: debt.principalCents + debt.penaltyCents }));
}

/** Argent de la société qu'elle ne peut pas retirer : pertes ouvertes et dettes. */
export async function lossReserved(tx: Tx, companyId: string, currency: string) {
  const rows = await tx.lossClaim.findMany({
    where: { companyId, currency, OR: [{ status: { in: OPEN } }, unpaidAdvance] },
    select: { amountCents: true, paidBy: true },
  });
  return rows.reduce((sum, row) => sum + row.amountCents + (row.paidBy === "PLATFORM" ? penaltyOf(row.amountCents) : 0), 0);
}

/**
 * La société revient : tout ce que Kuetu Shop a avancé, plus 50 % d'amende, payé
 * hors application (`reference`) ou pris sur son portefeuille.
 */
export async function reinstateCompany(companyId: string, reference: string | null, actorUserId: string) {
  await withDbRetry(() =>
    prisma.$transaction(async (tx) => {
      await lockCompany(tx, companyId);
      if (await tx.lossClaim.count({ where: { companyId, status: "INVOICED" } })) {
        throw new LossError("Des factures sont encore ouvertes : réglez-les d'abord");
      }
      const claims = await tx.lossClaim.findMany({ where: { companyId, ...unpaidAdvance } });
      if (claims.length === 0) throw new LossError("Cette société ne doit rien à Kuetu Shop");
      for (const claim of claims) {
        const currency = parseCurrency(claim.currency);
        const penalty = penaltyOf(claim.amountCents);
        const total = claim.amountCents + penalty;
        if (!reference) {
          if ((await balanceIn(tx, companyId, currency)) < total) {
            throw new LossError("Le portefeuille de la société ne couvre pas la somme due");
          }
          await tx.courierCompanyEntry.create({
            data: { companyId, kind: "LOSS_CHARGE", amountCents: -total, currency, orderId: claim.orderId },
          });
        }
        // L'avance revient en trésorerie ; l'amende est un revenu de Kuetu Shop.
        await ensureTreasury(tx);
        const key = currency === "CDF" ? "cdfCents" : currency === "KW" ? "kwCents" : "usdCents";
        await tx.platformTreasury.update({ where: { id: "chipshop" }, data: { [key]: { increment: claim.amountCents } } });
        await tx.paymentAudit.create({
          data: {
            actorUserId,
            actorType: "SYSTEM",
            action: "LOSS_ADVANCE_REPAID",
            detail: { claimId: claim.id, companyId, amountCents: claim.amountCents, currency, reference },
          },
        });
        await creditTreasury(tx, { amountCents: penalty, currency, kind: "LOSS_PENALTY", orderId: claim.orderId, actorUserId });
        await tx.lossClaim.update({
          where: { id: claim.id },
          data: { repaidAt: new Date(), penaltyCents: penalty, repaymentReference: reference },
        });
      }
      // Suspendue pour un autre motif : la réactivation reste une décision à part.
      await tx.courierCompany.updateMany({
        where: { id: companyId, statusReason: LOSS_SUSPENSION_REASON, endedAt: null },
        data: { isActive: true, suspendedAt: null, statusReason: null },
      });
    }),
  );
  await notify(
    await companyUserIds(companyId),
    `loss-reinstated:${companyId}:${Date.now()}`,
    "Paiement reçu",
    "La somme due à Kuetu Shop est réglée.",
    "/partner",
  );
}

export async function lossEligibleOrders(companyId: string) {
  const orders = await withDbRetry(() =>
    prisma.order.findMany({
      where: lossEligibleWhere(companyId),
      orderBy: { courierPickedUpAt: "desc" },
      take: 100,
      select: {
        id: true,
        courierPickedUpAt: true,
        deliveryCommune: true,
        product: { select: { title: true } },
        courier: { select: { name: true } },
        handover: { select: { shipment: { select: { id: true } } } },
      },
    }),
  );
  return orders.map((order) => ({
    id: order.id,
    title: order.product.title,
    // Colis d'une autre ville pas encore confié à un livreur : il est au point de retrait.
    courier: order.handover?.shipment ? "au point de retrait" : (order.courier?.name ?? null),
    commune: order.deliveryCommune,
    pickedUpAt: order.courierPickedUpAt,
  }));
}

export async function requirePlatform(userId: string) {
  if (!(await assertChipShopOwner(userId)).isOwner) throw new LossError("Réservé à l'équipe Kuetu Shop", 403);
}
