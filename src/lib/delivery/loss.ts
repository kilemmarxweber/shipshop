/**
 * Colis perdu ou abîmé entre les mains d'une société de livraison. Règles
 * validées par le responsable ShipShop :
 * - la société valide la perte, ShipShop est informé ; 24 h plus tard son
 *   portefeuille est débité, ou une facture lui est adressée s'il est vide ;
 * - la boutique est payée pour le colis perdu ; le même article est racheté
 *   à la même boutique, sinon à une autre, à son prix actuel ;
 * - la société garde les frais de livraison et livre elle-même le
 *   remplacement, ou les laisse à la société à qui elle cède la course ;
 * - article introuvable : l'acheteur est remboursé de tout, la société paie,
 *   part ShipShop sur la course comprise.
 */
import { randomUUID } from "node:crypto";
import type { LossClaim, Prisma } from "@/generated/prisma/client";
import { releaseEscrowToSeller } from "@/lib/checkout";
import { balanceIn, lockCompany } from "@/lib/company-wallet/ledger";
import { findBestCourier } from "@/lib/courier-match";
import { attachOrderToMission, followCourierChange } from "@/lib/delivery/mission";
import { buildHandoverQrPayload } from "@/lib/handover";
import { assertChipShopOwner } from "@/lib/kyc";
import { formatMoney, parseCurrency, shopFxRates, walletCents } from "@/lib/money";
import { enqueueNotificationSafe } from "@/lib/notify/engine";
import { lockWallet } from "@/lib/payments/ledger";
import { getPlatformFeeSettings, shippingFeeCents } from "@/lib/platform-fees";
import { creditTreasury } from "@/lib/platform-ledger";
import { PeopleError } from "@/lib/people/partners";
import { prisma, withDbRetry } from "@/lib/prisma";
import { createShopHandover, maybeCompleteShopHandover } from "@/lib/shop-handover";
import { SYSTEM_ORG_SLUG } from "@/lib/system-org";
import { applyBucketDelta } from "@/lib/wallet-buckets";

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

export const LOSS_TYPES = ["LOST", "DAMAGED"] as const;
const OPEN = ["NOTIFIED", "INVOICED"];

const ORDER_INCLUDE = {
  product: true,
  shop: true,
  courier: { select: { id: true, name: true, companyId: true } },
  handover: { select: { shipment: { select: { id: true } } } },
  supportRefund: { select: { id: true } },
  lossClaim: { select: { id: true } },
  replacesClaim: { select: { id: true } },
} satisfies Prisma.OrderInclude;

type LossOrder = Prisma.OrderGetPayload<{ include: typeof ORDER_INCLUDE }>;

/** Colis que la société a retiré et pas encore remis : seuls ceux-là peuvent être perdus. */
export function lossEligibleWhere(companyId: string) {
  return {
    fulfillmentType: "DELIVERY",
    purchaseType: "REAL_STOCK",
    courier: { companyId },
    courierPickedUpAt: { not: null },
    returnedAt: null,
    escrowReleasedAt: null,
    status: { notIn: ["DELIVERED", "PICKED_UP", "CANCELLED", "REFUNDED"] },
    supportRefund: null,
    lossClaim: null,
    replacesClaim: null,
    NOT: { handover: { shipment: { isNot: null } } },
  } satisfies Prisma.OrderWhereInput;
}

const normalize = (value: string) =>
  value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/g, " ").trim();

/**
 * Article de remplacement : le même produit s'il reste du stock, sinon le
 * moins cher de même titre et de même catégorie dans une autre boutique de la
 * ville, avec la même couleur, la même taille et la même monnaie.
 */
async function findReplacement(tx: Tx, order: LossOrder) {
  const quantity = Math.max(1, order.quantity);
  const available = { status: "ACTIVE" as const, quantity: { gte: quantity }, shop: { isActive: true } };
  const same = await tx.product.findFirst({ where: { id: order.productId, ...available }, include: { shop: true } });
  if (same) return same;
  if (!order.shop.cityId) return null;
  const others = await tx.product.findMany({
    where: {
      ...available,
      shopId: { not: order.shopId },
      shop: { isActive: true, cityId: order.shop.cityId, NOT: { ownerUserId: order.buyerId } },
      category: order.product.category,
      currency: order.product.currency,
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

/** Part ShipShop sur la course, due même quand tout est remboursé. */
async function runFee(order: LossOrder) {
  if (order.shippingCents <= 0) return 0;
  const settings = await getPlatformFeeSettings();
  return shippingFeeCents(
    order.shippingCents,
    parseCurrency(order.product.currency),
    shopFxRates(order.shop),
    settings.shippingFeeBps,
  );
}

async function platformUserIds() {
  const members = await withDbRetry(() =>
    prisma.member.findMany({
      where: { organization: { slug: SYSTEM_ORG_SLUG }, role: { in: ["owner", "admin"] } },
      select: { userId: true },
    }),
  );
  return members.map((member) => member.userId);
}

async function companyUserIds(companyId: string) {
  const members = await withDbRetry(() =>
    prisma.courierCompanyMember.findMany({ where: { companyId }, select: { userId: true } }),
  );
  return members.map((member) => member.userId);
}

async function notify(userIds: string[], key: string, title: string, body: string, href: string) {
  await Promise.all(
    [...new Set(userIds)].map((userId) =>
      enqueueNotificationSafe({
        userId,
        eventType: "DELIVERY_LOSS",
        category: "delivery",
        priority: "high",
        title,
        body,
        href,
        dedupeKey: `${key}:${userId}`,
        groupKey: "delivery-loss",
      }),
    ),
  );
}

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
  const fee = await withDbRetry(() => getPlatformFeeSettings());

  const claim = await withDbRetry(() =>
    prisma.$transaction(async (tx) => {
      // Même verrou que la remise et l'annulation.
      await tx.order.updateMany({ where: { id: input.orderId }, data: { updatedAt: new Date() } });
      const order = await tx.order.findFirst({
        where: { id: input.orderId, ...lossEligibleWhere(input.companyId) },
        include: ORDER_INCLUDE,
      });
      if (!order) {
        throw new LossError("Ce colis ne peut pas être déclaré : il doit être chez un de vos livreurs, non remis");
      }
      const currency = parseCurrency(order.product.currency);
      const replacement = await findReplacement(tx, order);
      const amountCents = replacement
        ? replacement.priceCents * Math.max(1, order.quantity)
        : order.productCents +
          shippingFeeCents(order.shippingCents, currency, shopFxRates(order.shop), fee.shippingFeeBps);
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
      return created;
    }),
  );

  const amount = formatMoney(claim.amountCents, claim.currency);
  await notify(
    await companyUserIds(claim.companyId),
    `loss-declared:${claim.id}`,
    "Colis perdu : débit dans 24 h",
    `${amount} seront prélevés sur le portefeuille de la société, ou facturés si le solde ne suffit pas.`,
    "/partner",
  );
  await notify(
    await platformUserIds(),
    `loss-admin:${claim.id}`,
    "Perte déclarée",
    `Une société déclare un colis ${claim.type === "LOST" ? "perdu" : "abîmé"} (${amount}).`,
    "/shops/admin/losses",
  );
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
    data: { orderId: order.id, status: "REFUNDED", note: "Article introuvable : vous êtes remboursé en entier" },
  });
}

type Replacement = NonNullable<Awaited<ReturnType<typeof findReplacement>>>;

/** Nouvelle commande, payée par la société ; l'acheteur garde son paiement d'origine. */
async function createReplacementOrder(
  tx: Tx,
  order: LossOrder,
  claim: LossClaim,
  product: Replacement,
  courier: Awaited<ReturnType<typeof findBestCourier>> | null,
) {
  const quantity = Math.max(1, order.quantity);
  const productCents = product.priceCents * quantity;
  const sameShop = product.shopId === order.shopId;
  const taken = await tx.product.updateMany({
    where: { id: product.id, status: "ACTIVE", quantity: { gte: quantity } },
    data: { quantity: { decrement: quantity } },
  });
  if (taken.count !== 1) throw new LossError("Stock parti entre-temps, nouvel essai");
  await tx.product.updateMany({ where: { id: product.id, quantity: { lte: 0 } }, data: { status: "SOLD" } });

  const handover = await createShopHandover(tx, order.buyerId, product.shopId);
  const status = courier ? ("ASSIGNED" as const) : ("PAID" as const);
  const created = await tx.order.create({
    data: {
      buyerId: order.buyerId,
      shopId: product.shopId,
      productId: product.id,
      productCents,
      quantity,
      shippingCents: order.shippingCents,
      totalCents: productCents + order.shippingCents,
      amountCents: productCents + order.shippingCents,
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
      deliveryCompanyId: claim.companyId,
      distanceKm: sameShop ? order.distanceKm : null,
      courierDistanceKm: courier?.eta.distanceKm ?? null,
      etaMinutes: courier?.eta.etaMinutes ?? null,
      etaAt: courier?.eta.etaAt ?? null,
      deliveryStage: courier ? "ASSIGNED" : null,
      status,
      paidAt: new Date(),
    },
  });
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
  const code = `${handover.code}-${created.id.slice(-4).toUpperCase()}`;
  await tx.pickupReceipt.create({
    data: {
      orderId: created.id,
      code,
      qrPayload: buildHandoverQrPayload({ orderId: created.id, code, shopId: product.shopId }),
    },
  });
  await tx.deliveryEvent.create({
    data: { orderId: created.id, status, note: "Remplacement d'un colis perdu : rien à payer" },
  });
  return created;
}

export type SettleResult = "REPLACED" | "REFUNDED" | "INVOICED" | "SKIPPED";

/**
 * Règle un dossier : débit du portefeuille (ou facture), puis remplacement ou
 * remboursement. `invoicePayment` : ShipShop confirme que la facture est payée.
 */
export async function settleLoss(
  claimId: string,
  invoicePayment?: { reference: string },
): Promise<SettleResult> {
  const found = await withDbRetry(() =>
    prisma.lossClaim.findUnique({
      where: { id: claimId },
      include: { order: { include: ORDER_INCLUDE } },
    }),
  );
  if (!found || !OPEN.includes(found.status)) return "SKIPPED";

  // Le livreur est cherché hors transaction.
  const preview = found.buyerRefundedAt ? null : await withDbRetry(() => findReplacement(prisma, found.order));
  const courier =
    preview && found.order.deliveryLat != null && found.order.deliveryLng != null
      ? await findBestCourier({
          destLat: found.order.deliveryLat,
          destLng: found.order.deliveryLng,
          commune: found.order.deliveryCommune,
          shopId: preview.shopId,
          zoneId: found.order.zoneId,
          companyId: found.companyId,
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
      const cost = replacement ? replacement.priceCents * Math.max(1, order.quantity) : order.productCents + fee;
      // Article introuvable : l'acheteur n'attend pas le paiement de la société.
      let buyerRefundedAt = claim.buyerRefundedAt;
      if (!replacement && !buyerRefundedAt) {
        await refundBuyer(tx, order);
        buyerRefundedAt = new Date();
      }

      // Facture payée hors application : son montant doit couvrir le coût actuel.
      const invoiceCovers = Boolean(invoicePayment) && claim.status === "INVOICED" && cost <= claim.amountCents;
      const fromWallet = !invoiceCovers && (await balanceIn(tx, claim.companyId, currency)) >= cost;
      if (!invoiceCovers && !fromWallet) {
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
        return { result: "INVOICED" as const, cost, newInvoice, order, claim };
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

      // La boutique est payée pour le colis perdu, commission ShipShop prise.
      await releaseEscrowToSeller(tx, order.id);
      let replacementOrderId: string | null = null;
      if (replacement) {
        const created = await createReplacementOrder(
          tx,
          order,
          claim,
          replacement,
          preview?.id === replacement.id ? courier : null,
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
          paidBy: fromWallet ? "WALLET" : "INVOICE",
          paymentReference: invoiceCovers ? invoicePayment!.reference : null,
          settledAt: new Date(),
        },
      });
      return { result, cost, newInvoice: false, order, claim };
    }),
  );
  if (!outcome) return "SKIPPED";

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
  } else {
    await notify(
      [...company, ...admins],
      `loss-settled:${claimId}`,
      outcome.result === "REPLACED" ? "Colis perdu : article racheté" : "Colis perdu : acheteur remboursé",
      `${amount} à la charge de la société.`,
      "/partner",
    );
    await notify(
      [outcome.order.buyerId],
      `loss-buyer:${claimId}`,
      outcome.result === "REPLACED" ? "Votre article est renvoyé" : "Commande remboursée",
      outcome.result === "REPLACED"
        ? `« ${outcome.order.product.title} » a été perdu. Un nouvel article part, sans rien à payer.`
        : `« ${outcome.order.product.title} » a été perdu et n'est plus disponible. Vous êtes remboursé en entier.`,
      "/orders",
    );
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
  createdAt: true,
  company: { select: { legalName: true } },
  order: { select: { quantity: true, product: { select: { title: true } }, shop: { select: { name: true } } } },
  replacementOrder: {
    select: { status: true, courierPickedUpAt: true, deliveryCompanyId: true, shop: { select: { name: true } } },
  },
} satisfies Prisma.LossClaimSelect;

/** Dossiers d'une société, ou tous pour ShipShop (`companyId` null). */
export async function listLossClaims(companyId: string | null) {
  return withDbRetry(() =>
    prisma.lossClaim.findMany({
      where: companyId ? { companyId } : {},
      orderBy: { createdAt: "desc" },
      take: 100,
      select: CLAIM_SELECT,
    }),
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
      },
    }),
  );
  return orders.map((order) => ({
    id: order.id,
    title: order.product.title,
    courier: order.courier?.name ?? null,
    commune: order.deliveryCommune,
    pickedUpAt: order.courierPickedUpAt,
  }));
}

export async function requirePlatform(userId: string) {
  if (!(await assertChipShopOwner(userId)).isOwner) throw new LossError("Réservé à l'équipe ShipShop", 403);
}
