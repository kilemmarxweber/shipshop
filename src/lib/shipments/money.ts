/**
 * Argent du transport entre villes.
 *
 * Le client paie le prix qu'il a accepté ; la boutique le reçoit aussitôt, en
 * entier, pour payer le transporteur. Si l'envoi est annulé avant la remise au
 * transporteur, elle le rend en entier. Son portefeuille ne couvre plus la
 * somme : le remboursement reste dû (REFUND_DUE), avec les mêmes règles que les
 * autres remboursements en attente (`shipdeal-preorder/refund-due.ts`) :
 * retraits bloqués, puis boutiques suspendues passé le délai, et client
 * remboursé dès que possible par la tâche périodique.
 *
 * La livraison à domicile, depuis le partenaire de destination, est différente :
 * elle est gardée dans la commande (`shippingCents`) jusqu'à ce que le livreur
 * prenne le colis, puis versée à sa société, moins la part Kwetu Shop
 * (`courier-step.ts`). Rendue ensuite au client (trajet raté) : elle est reprise
 * sur le portefeuille de la société, et Kwetu Shop rend sa part.
 *
 * Jamais de solde négatif, jamais de crédit sans débit. N'importe pas
 * checkout.ts (qui appelle ce fichier à l'annulation d'une commande).
 */
import type { Prisma, ShipmentQuote } from "@/generated/prisma/client";
import { balanceIn, companyPaidFor, creditCompanyDelivery, reclaimCompanyDelivery } from "@/lib/company-wallet/ledger";
import { parseCurrency, shopFxRates, walletCents } from "@/lib/money";
import { scheduleNotice } from "@/lib/notify/order-notices";
import { lockWallet, writeAudit, type AuditCtx } from "@/lib/payments/ledger";
import { courierNetCents, loadFeeRates, shippingFeeCents } from "@/lib/platform-fees";
import { absorbInTreasury, creditTreasury, reverseShippingFee } from "@/lib/platform-ledger";
import { prisma, withDbRetry } from "@/lib/prisma";
import {
  courierFacts,
  paidCents,
  SHIPPED,
  type ShipmentActor,
  type ShipmentEventType,
} from "@/lib/shipments/rules";
import {
  reactivateSellerShopsIfClear,
  refundDueDeadlineFrom,
  suspendSellerShops,
} from "@/lib/shipdeal-preorder/refund-due";
import { applyBucketDelta, drainBucketsData } from "@/lib/wallet-buckets";

export type Tx = Prisma.TransactionClient;

export async function addShipmentEvent(
  tx: Tx,
  input: {
    shipmentId: string;
    type: ShipmentEventType;
    actorUserId?: string | null;
    actorRole?: ShipmentActor | null;
    note?: string | null;
    reference?: string | null;
  },
) {
  // Champs repris un à un : un appelant peut passer le corps entier d'une requête.
  const { shipmentId, type, actorUserId = null, actorRole = null, note = null, reference = null } = input;
  await tx.shipmentEvent.create({ data: { shipmentId, type, actorUserId, actorRole, note, reference } });
}

/** L'expédition et celles qui voyagent avec elle. */
export const inGroup = (shipmentId: string) => ({ OR: [{ id: shipmentId }, { leadId: shipmentId }] });

/** Verrou : une seule action à la fois sur une expédition. */
export async function lockShipment(tx: Tx, id: string) {
  await tx.shipment.update({ where: { id }, data: { updatedAt: new Date() }, select: { id: true } });
}

/**
 * Verrou avant d'annuler une commande : l'expédition d'abord, comme toutes ses
 * actions, puis la commande. Deux annulations simultanées se suivent, et la
 * seconde voit la commande déjà remboursée.
 */
export async function lockForCancel(tx: Tx, orderId: string) {
  const order = await tx.order.findUnique({
    where: { id: orderId },
    select: { handover: { select: { shipment: { select: { id: true, leadId: true } } } } },
  });
  const shipment = order?.handover?.shipment;
  const shipmentId = shipment && (shipment.leadId ?? shipment.id);
  if (shipmentId) {
    await lockShipment(tx, shipmentId);
    await releaseDeliveryOf(tx, shipmentId, orderId);
  }
  await tx.order.updateMany({ where: { id: orderId }, data: { updatedAt: new Date() } });
}

const deliveryOrders = (tx: Tx, shipmentId: string) =>
  tx.order.findMany({
    where: { handover: { shipment: inGroup(shipmentId) }, status: { notIn: ["CANCELLED", "REFUNDED"] }, lossClaim: null },
    orderBy: { createdAt: "asc" },
    select: {
      id: true,
      shippingCents: true,
      courierId: true,
      courierPickedUpAt: true,
      deliveryStage: true,
      product: { select: { currency: true } },
      pickupReceipt: { select: { scannedAt: true } },
      // Non vide : livraison déjà versée à la société du livreur.
      platformFees: { where: { kind: "SHIPPING", reversedAt: null }, select: { id: true } },
    },
  });

/**
 * Commande sur le point d'être annulée, qui porte la livraison à domicile du
 * colis : la livraison passe sur un autre article, ou est rendue s'il n'en
 * reste pas. Refusé tant que le livreur a le colis.
 */
async function releaseDeliveryOf(tx: Tx, shipmentId: string, orderId: string) {
  const orders = await deliveryOrders(tx, shipmentId);
  const order = orders.find((row) => row.id === orderId);
  if (!order) return;
  if (courierFacts(orders).parcelOut) {
    throw new Error(
      orders.some((row) => row.courierId && row.courierPickedUpAt)
        ? "Le livreur a le colis : attends la remise au client ou le retour au point de retrait."
        : "Le code du client a été vérifié au retrait : attends sa confirmation ou son signalement.",
    );
  }
  if (order.shippingCents <= 0) return;
  const other = orders.find((row) => row.id !== orderId);
  if (!other) {
    await refundFinalDelivery(tx, { shipmentId, audit: { actorType: "SYSTEM" }, actorRole: null });
    return;
  }
  // Déjà versée : elle reste sur cet article, sinon elle serait versée deux fois.
  if (order.platformFees.length) return;
  const cents = order.shippingCents;
  await tx.order.update({
    where: { id: order.id },
    data: { shippingCents: 0, totalCents: { decrement: cents } },
  });
  await tx.order.update({
    where: { id: other.id },
    data: { shippingCents: { increment: cents }, totalCents: { increment: cents } },
  });
}

/**
 * Livraison déjà versée puis rendue au client : la société du livreur la rend
 * sur son portefeuille, Kwetu Shop rend sa part et prend à sa charge ce que la
 * société n'a plus (et l'écart d'arrondi entre les deux parts).
 */
async function takeBackDelivery(tx: Tx, order: { id: string; shippingCents: number; product: { currency: string } }) {
  const fee = await reverseShippingFee(tx, order.id);
  let back = fee?.amountCents ?? 0;
  const paid = await companyPaidFor(tx, order.id);
  if (paid) back += await reclaimCompanyDelivery(tx, paid);
  await absorbInTreasury(tx, {
    amountCents: order.shippingCents - back,
    currency: order.product.currency,
    reason: "COURIER_SHARE",
    orderId: order.id,
    detail: { finalDelivery: true, companyId: paid?.companyId ?? null },
  });
  await tx.order.update({ where: { id: order.id }, data: { shippingFeeCents: 0 } });
}

/**
 * Ce qui manque au portefeuille de la société du livreur pour rendre une
 * livraison qu'elle a déjà reçue. 0 : rien de versé, ou elle a de quoi.
 */
export async function deliveryShortfall(tx: Tx, shipmentId: string) {
  let cents = 0;
  let currency: string | null = null;
  for (const order of await deliveryOrders(tx, shipmentId)) {
    if (order.shippingCents <= 0 || !order.platformFees.length) continue;
    const paid = await companyPaidFor(tx, order.id);
    if (!paid) continue;
    const balance = await balanceIn(tx, paid.companyId, parseCurrency(paid.currency));
    cents += Math.max(0, paid.amountCents - balance);
    currency = paid.currency;
  }
  return { cents, currency };
}

/**
 * Rend au client la livraison à domicile : gardée, ou reprise à la société du
 * livreur si elle lui a été versée. Renvoie le montant rendu.
 */
export async function refundFinalDelivery(
  tx: Tx,
  input: { shipmentId: string; audit: AuditCtx; actorRole: ShipmentActor | null; note?: string | null },
) {
  const { shipmentId, audit, actorRole, note } = input;
  const shipment = await tx.shipment.findUniqueOrThrow({
    where: { id: shipmentId },
    select: { buyerId: true, shopId: true, events: { where: { type: "DELIVERY_PAID" }, select: { id: true } } },
  });
  let cents = 0;
  let currency: string | null = null;
  for (const order of await deliveryOrders(tx, shipmentId)) {
    if (order.shippingCents <= 0) continue;
    cents += order.shippingCents;
    currency = order.product.currency;
    if (order.platformFees.length) await takeBackDelivery(tx, order);
    await credit(
      tx,
      {
        userId: shipment.buyerId,
        cents: order.shippingCents,
        currency: order.product.currency,
        type: "REFUND",
        reference: `DLV-REF-${shipmentId}-${shipment.events.length}`,
        metadata: { transport: "DELIVERY_REFUNDED", shipmentId, deliveryOrderId: order.id, shopId: shipment.shopId },
      },
      "BUYER",
    );
    await tx.order.update({
      where: { id: order.id },
      data: { shippingCents: 0, totalCents: { decrement: order.shippingCents } },
    });
  }
  if (cents === 0) return { cents, currency };
  await addShipmentEvent(tx, { shipmentId, type: "DELIVERY_REFUNDED", actorUserId: audit.actorUserId, actorRole, note });
  await writeAudit(tx, { ...audit, action: "FINAL_DELIVERY_REFUNDED", detail: { shipmentId, cents, currency } });
  return { cents, currency };
}

async function lockedWallet(tx: Tx, userId: string) {
  const wallet = await tx.wallet.upsert({
    where: { userId },
    create: { userId, balanceCents: 0, currency: "USD" },
    update: {},
  });
  await lockWallet(tx, wallet.id);
  return tx.wallet.findUniqueOrThrow({ where: { id: wallet.id } });
}

type Move = {
  userId: string;
  cents: number;
  currency: string;
  type: "ADJUSTMENT" | "REFUND";
  reference: string;
  metadata: Prisma.InputJsonObject;
};

/** Verse une somme. Boutique : pot des ventes. Client : pot « à dépenser ». */
async function credit(tx: Tx, move: Move, bucket: "VENDOR" | "BUYER") {
  const currency = parseCurrency(move.currency);
  const wallet = await lockedWallet(tx, move.userId);
  await tx.wallet.update({
    where: { id: wallet.id },
    data: applyBucketDelta(wallet, currency, move.cents, bucket),
  });
  await journal(tx, wallet.id, move, walletCents(wallet, currency) + move.cents, move.cents);
}

async function journal(tx: Tx, walletId: string, move: Move, balanceAfterCents: number, amountCents: number) {
  await tx.walletTransaction.create({
    data: {
      walletId,
      type: move.type,
      amountCents,
      currency: parseCurrency(move.currency),
      balanceAfterCents,
      provider: "INTERNAL",
      status: "SUCCESS",
      reference: move.reference,
      metadata: move.metadata,
    },
  });
}

/** Transport payé par le client : versé en entier à la boutique. */
export async function payTransportToShop(
  tx: Tx,
  input: { quote: ShipmentQuote; shopId: string; buyerId: string; sellerUserId: string },
) {
  const { quote, shopId, buyerId, sellerUserId } = input;
  await credit(
    tx,
    {
      userId: sellerUserId,
      cents: quote.dueCents,
      currency: quote.currency,
      type: "ADJUSTMENT",
      reference: `TRS-${quote.id}`,
      metadata: { transport: "PAID", shipmentId: quote.shipmentId, quoteId: quote.id, shopId, buyerId },
    },
    "VENDOR",
  );
}

type Settled = "refunded" | "waiting" | "suspended";

/** Rend un devis payé si le portefeuille de la boutique le couvre ; sinon il reste dû. */
async function settleQuote(
  tx: Tx,
  quote: ShipmentQuote,
  ctx: { audit: AuditCtx; buyerId: string; shopId: string; now: Date },
): Promise<Settled> {
  const { audit, buyerId, shopId, now } = ctx;
  const sellerId = quote.sellerUserId!;
  const currency = parseCurrency(quote.currency);
  const cents = quote.dueCents;
  const detail = { shipmentId: quote.shipmentId, quoteId: quote.id, cents, currency };

  const seller = await lockedWallet(tx, sellerId);
  const available = walletCents(seller, currency);
  if (available < cents) {
    if (quote.status !== "REFUND_DUE") {
      await tx.shipmentQuote.update({
        where: { id: quote.id },
        data: { status: "REFUND_DUE", refundDueAt: now, refundDeadline: refundDueDeadlineFrom(now) },
      });
      await addShipmentEvent(tx, { shipmentId: quote.shipmentId, type: "REFUND_DUE", actorUserId: audit.actorUserId });
      await writeAudit(tx, { ...audit, action: "TRANSPORT_REFUND_DUE", detail });
      return "waiting";
    }
    if (quote.suspendedAt || !quote.refundDeadline || quote.refundDeadline > now) return "waiting";
    await suspendSellerShops(tx, sellerId, now);
    await tx.shipmentQuote.update({ where: { id: quote.id }, data: { suspendedAt: now } });
    await writeAudit(tx, { ...audit, action: "TRANSPORT_REFUND_OVERDUE", detail });
    return "suspended";
  }

  const metadata = { transport: "REFUNDED", shipmentId: quote.shipmentId, quoteId: quote.id, shopId, buyerId };
  await tx.wallet.update({
    where: { id: seller.id },
    data: drainBucketsData(seller, currency, cents, ["VENDOR", "BUYER", "COURIER"]),
  });
  const reference = `TRS-REF-${quote.id}`;
  await journal(
    tx,
    seller.id,
    { userId: sellerId, cents, currency, type: "ADJUSTMENT", reference, metadata },
    available - cents,
    -cents,
  );
  await credit(tx, { userId: buyerId, cents, currency, type: "REFUND", reference, metadata }, "BUYER");
  await tx.shipmentQuote.update({ where: { id: quote.id }, data: { status: "REFUNDED", refundedAt: now } });
  await addShipmentEvent(tx, { shipmentId: quote.shipmentId, type: "REFUNDED", actorUserId: audit.actorUserId });
  await writeAudit(tx, { ...audit, action: "TRANSPORT_REFUNDED", detail });
  await reactivateSellerShopsIfClear(tx, sellerId, now);
  return "refunded";
}

/** Rend au client tout le transport payé. L'expédition doit être verrouillée. */
export async function refundTransport(
  tx: Tx,
  input: { shipment: { id: string; buyerId: string; shopId: string }; audit: AuditCtx; now?: Date },
) {
  const { shipment, audit, now = new Date() } = input;
  const paid = await tx.shipmentQuote.findMany({ where: { shipmentId: shipment.id, status: "ACCEPTED" } });
  let waiting = false;
  for (const quote of paid) {
    const result = await settleQuote(tx, quote, { audit, buyerId: shipment.buyerId, shopId: shipment.shopId, now });
    waiting ||= result !== "refunded";
    scheduleRefundNotice(quote.id);
  }
  return { cents: paidCents(paid), currency: paid[0]?.currency ?? null, waiting };
}

/** Le texte dépend de ce qui est vraiment enregistré : sans effet si l'opération échoue. */
function scheduleRefundNotice(quoteId: string) {
  scheduleNotice("transport refund", async () => {
    const { notifyTransportRefund } = await import("@/lib/shipments/notices");
    await notifyTransportRefund(quoteId);
  });
}

/**
 * Commande d'un colis entre villes annulée (appelé après `lockForCancel`, avant
 * de rembourser les articles). Pas encore remis au transporteur : transport rendu en entier, et
 * colis à peser de nouveau s'il reste des articles. Déjà remis : le client ne
 * peut plus annuler ; la boutique peut, mais le transport n'est pas rendu,
 * sauf décision de l'équipe.
 */
export async function onOrderCancelled(
  tx: Tx,
  order: { id: string; handoverId: string | null },
  actorUserId: string,
) {
  await onCollectOrderCancelled(tx, order.id, actorUserId);
  if (!order.handoverId) return;
  const shipment = await tx.shipment.findUnique({ where: { handoverId: order.handoverId } });
  if (!shipment || shipment.status === "CANCELLED") return;
  // Expédition groupée : le transport payé et le voyage sont ceux de la principale.
  const root = shipment.leadId
    ? await tx.shipment.findUniqueOrThrow({ where: { id: shipment.leadId } })
    : shipment;
  const shipped = SHIPPED.has(root.status);
  if (shipped && actorUserId === shipment.buyerId) {
    throw new Error(
      "Colis déjà remis au transporteur : la commande ne peut plus être annulée. Écris à la boutique en cas de problème.",
    );
  }
  const openIn = (where: Prisma.OrderWhereInput) =>
    tx.order.count({
      where: { ...where, id: { not: order.id }, status: { notIn: ["CANCELLED", "REFUNDED"] }, lossClaim: null },
    });
  const left = await openIn({ handover: { shipment: inGroup(root.id) } });
  const ownLeft = await openIn({ handoverId: order.handoverId });
  const member = shipment.id !== root.id;
  if (shipped) {
    if (ownLeft === 0 && member && shipment.status !== "RECEIVED") await closeShipment(tx, shipment.id, actorUserId);
    if (left === 0 && root.status !== "RECEIVED") await closeShipment(tx, root.id, actorUserId);
    return;
  }
  await tx.shipmentQuote.updateMany({
    where: { shipmentId: root.id, status: "PROPOSED" },
    data: { status: "REPLACED", decidedAt: new Date() },
  });
  await refundTransport(tx, {
    shipment: root,
    audit: { actorUserId, actorType: "USER" },
  });
  if (ownLeft === 0 && member) await closeShipment(tx, shipment.id, actorUserId);
  // La boutique principale n'a plus rien et n'a rien reçu : chacune envoie de son côté.
  const dissolved = ownLeft === 0 && !member && left > 0 && (await dissolveGroup(tx, root.id, actorUserId));
  if (left === 0 || dissolved) {
    await closeShipment(tx, root.id, actorUserId);
  } else if (root.status !== "TO_WEIGH") {
    await tx.shipment.updateMany({
      where: { ...inGroup(root.id), status: { not: "CANCELLED" } },
      data: { status: "TO_WEIGH" },
    });
    await addShipmentEvent(tx, { shipmentId: root.id, type: "CONTENT_CHANGED", actorUserId });
  }
}

/** Défait un envoi groupé, tant qu'aucun colis n'a quitté sa boutique. */
async function dissolveGroup(tx: Tx, rootId: string, actorUserId: string) {
  const open = { status: { notIn: ["CANCELLED" as const, "REFUNDED" as const] } };
  const members = await tx.order.findMany({
    where: { handover: { shipment: { leadId: rootId } }, ...open },
    select: { id: true, collectMissionId: true, parcelLabel: { select: { collectedAt: true } } },
  });
  if (members.some((row) => row.parcelLabel?.collectedAt)) return false;
  for (const missionId of new Set(members.flatMap((row) => row.collectMissionId ?? []))) {
    await refundCollectRun(tx, missionId, actorUserId);
  }
  await tx.order.updateMany({
    where: { handover: { shipment: { leadId: rootId } } },
    data: { collectMissionId: null },
  });
  await tx.shipment.updateMany({
    where: { leadId: rootId, status: { not: "CANCELLED" } },
    data: { status: "TO_WEIGH" },
  });
  await tx.shipment.updateMany({ where: { leadId: rootId }, data: { leadId: null } });
  return true;
}

/** Annule une collecte pas encore commencée : chaque boutique expédie de son côté. */
export async function dissolveCollect(tx: Tx, missionId: string, actorUserId: string) {
  const member = await tx.order.findFirst({
    where: { collectMissionId: missionId },
    select: { handover: { select: { shipment: { select: { leadId: true } } } } },
  });
  const rootId = member?.handover?.shipment?.leadId;
  if (!rootId) return false;
  await lockShipment(tx, rootId);
  if (!(await dissolveGroup(tx, rootId, actorUserId))) return false;
  await addShipmentEvent(tx, { shipmentId: rootId, type: "CONTENT_CHANGED", actorUserId });
  return true;
}

// ─── Collecte entre boutiques ────────────────────────────────────

/** Rend les frais d'une collecte qui n'aura pas lieu. Sans effet s'ils sont déjà versés. */
export function refundCollectRun(tx: Tx, missionId: string, actorUserId: string | null) {
  return refundRun(tx, missionId, actorUserId, "COLLECT");
}

/** Course payée à part de la commande : collecte, ou trajet après un signalement. */
type PaidRun = "COLLECT" | "RUN";
const RUN_REF = { COLLECT: "COL", RUN: "RUN" } as const;

export async function refundRun(tx: Tx, missionId: string, actorUserId: string | null, run: PaidRun) {
  const claimed = await tx.deliveryMission.updateMany({
    where: {
      id: missionId,
      kind: run === "COLLECT" ? "COLLECT" : { notIn: ["COLLECT", "DELIVERY"] },
      releasedAt: null,
      refundedAt: null,
    },
    data: { refundedAt: new Date() },
  });
  if (claimed.count !== 1) return 0;
  const mission = await tx.deliveryMission.findUniqueOrThrow({ where: { id: missionId } });
  if (mission.feeCents <= 0) return 0;
  await credit(
    tx,
    {
      userId: mission.buyerId,
      cents: mission.feeCents,
      currency: mission.currency,
      type: "REFUND",
      reference: `${RUN_REF[run]}-REF-${mission.id}`,
      metadata: { transport: `${run}_REFUNDED`, missionId: mission.id },
    },
    "BUYER",
  );
  await writeAudit(tx, {
    actorUserId: actorUserId ?? undefined,
    actorType: actorUserId ? "USER" : "SYSTEM",
    action: `${run}_REFUNDED`,
    detail: { missionId: mission.id, cents: mission.feeCents, currency: mission.currency },
  });
  return mission.feeCents;
}

/**
 * La boutique qui expédie a tout reçu : les frais de collecte sont versés au
 * livreur, ou à sa société, moins la part Kwetu Shop. Une seule fois.
 */
export async function releaseCollectRun(tx: Tx, missionId: string, ignoreOrderId?: string) {
  const mission = await tx.deliveryMission.findUnique({
    where: { id: missionId },
    include: {
      courier: { select: { id: true, userId: true, companyId: true } },
      collectOrders: {
        where: { status: { notIn: ["CANCELLED", "REFUNDED"] }, ...(ignoreOrderId ? { id: { not: ignoreOrderId } } : {}) },
        select: { id: true, parcelLabel: { select: { depositedAt: true } } },
      },
    },
  });
  if (!mission || mission.kind !== "COLLECT" || mission.releasedAt || mission.refundedAt) return false;
  const { collectOrders } = mission;
  if (!collectOrders.length || collectOrders.some((row) => !row.parcelLabel?.depositedAt)) return false;
  return releaseRun(tx, mission, "COLLECT");
}

/** Verse une course finie à son livreur, ou à sa société, moins la part Kwetu Shop. Une seule fois. */
export async function releaseRun(
  tx: Tx,
  mission: {
    id: string;
    createdAt: Date;
    feeCents: number;
    currency: string;
    courier: { id: string; userId: string | null; companyId: string | null } | null;
  },
  run: PaidRun,
) {
  const { courier } = mission;
  if (!courier || (!courier.companyId && !courier.userId)) return false;
  const claimed = await tx.deliveryMission.updateMany({
    where: { id: mission.id, releasedAt: null, refundedAt: null },
    data: { releasedAt: new Date() },
  });
  if (claimed.count !== 1) return false;

  const currency = parseCurrency(mission.currency);
  const fx = shopFxRates();
  // Taux du jour où la course a été payée.
  const settings = (await loadFeeRates())(mission.createdAt);
  const fee = shippingFeeCents(mission.feeCents, currency, fx, settings.shippingFeeBps);
  const net = courierNetCents(mission.feeCents, currency, fx, settings.shippingFeeBps);
  if (courier.companyId) {
    await creditCompanyDelivery(tx, {
      companyId: courier.companyId,
      orderId: null,
      courierId: courier.id,
      cents: net,
      currency,
    });
  } else if (net > 0) {
    const wallet = await lockedWallet(tx, courier.userId!);
    await tx.wallet.update({ where: { id: wallet.id }, data: applyBucketDelta(wallet, currency, net, "COURIER") });
    await tx.walletTransaction.create({
      data: {
        walletId: wallet.id,
        type: "COURIER_PAYOUT",
        amountCents: net,
        currency,
        balanceAfterCents: walletCents(wallet, currency) + net,
        provider: "INTERNAL",
        status: "SUCCESS",
        reference: run === "COLLECT" ? `COL-${mission.id.slice(0, 8)}` : `RUN-${mission.id}`,
        metadata: { missionId: mission.id, gross: mission.feeCents, fee, net },
      },
    });
  }
  await creditTreasury(tx, {
    amountCents: fee,
    currency,
    kind: "SHIPPING",
    courierId: courier.id,
    fx,
    grossFeeCents: fee,
    providerCostCents: 0,
    partnerShareCents: net,
    feeBpsSnapshot: settings.shippingFeeBps,
    providerBpsSnapshot: 0,
  });
  return true;
}

/** Colis annulé avant son dépôt : la collecte se poursuit pour les autres, ou est rendue. */
async function onCollectOrderCancelled(tx: Tx, orderId: string, actorUserId: string) {
  const order = await tx.order.findUnique({ where: { id: orderId }, select: { collectMissionId: true } });
  if (!order?.collectMissionId) return;
  const left = await tx.order.count({
    where: {
      collectMissionId: order.collectMissionId,
      id: { not: orderId },
      status: { notIn: ["CANCELLED", "REFUNDED"] },
    },
  });
  if (left === 0) await refundCollectRun(tx, order.collectMissionId, actorUserId);
  else await releaseCollectRun(tx, order.collectMissionId, orderId);
}

/** Les expéditions rattachées suivent celle qui porte le colis. */
export async function mirrorGroup(tx: Tx, leadId: string) {
  if (!(await tx.shipment.count({ where: { leadId, status: { not: "CANCELLED" } } }))) return;
  const lead = await tx.shipment.findUniqueOrThrow({
    where: { id: leadId },
    select: {
      status: true,
      partnerId: true,
      handedAt: true,
      arrivedAt: true,
      partnerReceivedAt: true,
      receivedAt: true,
      carrierReference: true,
    },
  });
  await tx.shipment.updateMany({ where: { leadId, status: { not: "CANCELLED" } }, data: lead });
}

/**
 * Article déclaré perdu ou abîmé au point de retrait : noté sur l'expédition,
 * qui est close s'il ne reste plus rien à remettre. Le dossier de perte
 * (lib/delivery/loss) règle l'argent.
 */
export async function onParcelLost(tx: Tx, input: { shipmentId: string; actorUserId: string; note: string }) {
  const { shipmentId, actorUserId, note } = input;
  const { leadId } = await tx.shipment.findUniqueOrThrow({ where: { id: shipmentId }, select: { leadId: true } });
  const rootId = leadId ?? shipmentId;
  for (const id of new Set([shipmentId, rootId])) {
    await addShipmentEvent(tx, { shipmentId: id, type: "LOSS_DECLARED", actorUserId, actorRole: "PARTNER", note });
    const left = await tx.order.count({
      where: {
        handover: { shipment: id === rootId ? inGroup(id) : { id } },
        status: { notIn: ["CANCELLED", "REFUNDED"] },
        lossClaim: null,
      },
    });
    if (!left) await tx.shipment.update({ where: { id }, data: { status: "CANCELLED", cancelledAt: new Date() } });
  }
}

async function closeShipment(tx: Tx, id: string, actorUserId: string) {
  await tx.shipment.update({ where: { id }, data: { status: "CANCELLED", cancelledAt: new Date() } });
  await addShipmentEvent(tx, { shipmentId: id, type: "CANCELLED", actorUserId });
  // Le partenaire ne doit plus remettre ce colis. Sans effet s'il n'y en a pas.
  scheduleNotice("shipment cancelled", async () => {
    const { notifyShipment } = await import("@/lib/shipments/notices");
    await notifyShipment(id, "CANCELLED_PARTNER", "1");
  });
}

/** Relance les remboursements de transport en attente (tâche périodique). */
export async function runTransportRefundJob(opts: { limit?: number; now?: Date; shopIds?: string[] } = {}) {
  const now = opts.now ?? new Date();
  const due = await withDbRetry(() =>
    prisma.shipmentQuote.findMany({
      where: {
        status: "REFUND_DUE",
        ...(opts.shopIds ? { shipment: { shopId: { in: opts.shopIds } } } : {}),
      },
      orderBy: { refundDueAt: "asc" },
      take: opts.limit ?? 100,
      select: { id: true, shipmentId: true },
    }),
  );
  const summary = { checked: due.length, refunded: 0, suspended: 0, waiting: 0, failed: 0 };
  for (const row of due) {
    try {
      const result = await prisma.$transaction(
        async (tx) => {
          await lockShipment(tx, row.shipmentId);
          const quote = await tx.shipmentQuote.findUniqueOrThrow({
            where: { id: row.id },
            include: { shipment: { select: { buyerId: true, shopId: true } } },
          });
          // Déjà réglé par une autre exécution.
          if (quote.status !== "REFUND_DUE") return null;
          return settleQuote(tx, quote, { audit: { actorType: "SYSTEM" }, ...quote.shipment, now });
        },
        { timeout: 20_000 },
      );
      if (!result) continue;
      summary[result] += 1;
      if (result === "refunded") {
        const { notifyTransportRefund } = await import("@/lib/shipments/notices");
        await notifyTransportRefund(row.id);
      }
    } catch (error) {
      summary.failed += 1;
      console.error("[transport-refund]", row.id, error);
    }
  }
  return summary;
}
