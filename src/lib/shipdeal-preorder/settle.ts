/**
 * Crochets appelés par le moteur de commandes (`checkout.ts`) quand la
 * commande de remise d'une précommande (`Order.purchaseType = SHIPDEAL`)
 * est réglée ou remboursée. Ils ne bloquent jamais le paiement du vendeur :
 * une incohérence d'étape est tracée, pas levée.
 */
import {
  addEvent,
  moveStage,
  releaseAllAllocations,
  type Tx,
} from "./core";
import { canTransitionStage, isPreorderStage } from "./stages";
import { variantKey } from "./variant";

/** Remise confirmée (retrait ou livraison) : précommande clôturée. */
export async function onShipDealOrderSettled(tx: Tx, orderId: string) {
  const deal = await tx.shipDeal.findUnique({ where: { orderId } });
  if (!deal || deal.mode !== "PREORDER") return null;
  if (deal.stage === "COMPLETED") return deal;
  if (
    !isPreorderStage(deal.stage) ||
    !canTransitionStage(deal.stage, "COMPLETED", "SYSTEM")
  ) {
    await addEvent(tx, {
      shipDealId: deal.id,
      type: "MESSAGE",
      meta: { warning: "settle_unexpected_stage", stage: deal.stage, orderId },
    });
    return null;
  }

  const allocations = await tx.shipDealAllocation.findMany({
    where: { shipDealId: deal.id, status: "ACTIVE" },
  });
  for (const allocation of allocations) {
    // Sortie physique du stock réservé (une ligne par lot attribué)
    await tx.stockMovement.upsert({
      where: { idempotencyKey: `handover:${allocation.id}` },
      create: {
        shopId: deal.shopId,
        productId: deal.productId,
        optionColor: deal.optionColor,
        optionSize: deal.optionSize,
        variantKey: variantKey(deal.optionColor, deal.optionSize),
        kind: "PREORDER_HANDOVER",
        pool: "RESERVED",
        quantity: -allocation.quantity,
        supplyId: allocation.supplyId,
        allocationId: allocation.id,
        shipDealId: deal.id,
        orderId,
        note: "Remise à l'acheteur",
        idempotencyKey: `handover:${allocation.id}`,
      },
      update: {},
    });
  }

  return moveStage(tx, deal, "COMPLETED", "SYSTEM", {
    event: "COMPLETED",
    meta: { orderId },
    data: { completedAt: new Date() },
  });
}

/**
 * Remboursement décidé par l'équipe Kuetu Shop après la remise : la
 * précommande passe en « remboursée ». Les unités sont chez l'acheteur :
 * rien ne revient dans le stock réservé.
 */
export async function onShipDealSupportRefunded(
  tx: Tx,
  input: { orderId: string; actorUserId: string; refundCents: number },
) {
  const deal = await tx.shipDeal.findUnique({
    where: { orderId: input.orderId },
  });
  if (!deal || deal.mode !== "PREORDER" || deal.stage === "REFUNDED") {
    return null;
  }
  const now = new Date();
  await tx.shipDealPayment.updateMany({
    where: { shipDealId: deal.id, status: "SUCCESS" },
    data: { status: "REFUNDED", refundedAt: now },
  });
  if (
    !isPreorderStage(deal.stage) ||
    !canTransitionStage(deal.stage, "REFUNDED", "SYSTEM")
  ) {
    await addEvent(tx, {
      shipDealId: deal.id,
      type: "MESSAGE",
      actorUserId: input.actorUserId,
      meta: {
        warning: "support_refund_unexpected_stage",
        stage: deal.stage,
        orderId: input.orderId,
      },
    });
    return null;
  }
  return moveStage(tx, deal, "REFUNDED", "SYSTEM", {
    actorUserId: input.actorUserId,
    event: "REFUNDED",
    meta: {
      orderId: input.orderId,
      refundCents: input.refundCents,
      supportDecision: true,
    },
    data: { refundedAt: now, refundedCents: input.refundCents },
  });
}

/**
 * La commande de remise est annulée et remboursée par le moteur de commandes
 * (produit + livraison rendus à l'acheteur) : la précommande est clôturée
 * comme remboursée et ses unités libérées.
 */
export async function onShipDealOrderRefunded(
  tx: Tx,
  input: {
    orderId: string;
    actorUserId: string;
    refundCents: number;
    note: string;
  },
) {
  const deal = await tx.shipDeal.findUnique({
    where: { orderId: input.orderId },
  });
  if (!deal || deal.mode !== "PREORDER") return null;
  if (deal.stage === "REFUNDED") return deal;
  if (
    !isPreorderStage(deal.stage) ||
    !canTransitionStage(deal.stage, "CANCELLED", "SYSTEM")
  ) {
    await addEvent(tx, {
      shipDealId: deal.id,
      type: "MESSAGE",
      actorUserId: input.actorUserId,
      meta: {
        warning: "refund_unexpected_stage",
        stage: deal.stage,
        orderId: input.orderId,
      },
    });
    return null;
  }

  await releaseAllAllocations(tx, {
    shipDealId: deal.id,
    actorUserId: input.actorUserId,
    reason: "Commande de remise annulée",
  });
  const now = new Date();
  await tx.shipDealPayment.updateMany({
    where: { shipDealId: deal.id, status: "SUCCESS" },
    data: { status: "REFUNDED", refundedAt: now },
  });
  const cancelled = await moveStage(tx, deal, "CANCELLED", "SYSTEM", {
    actorUserId: input.actorUserId,
    event: "CANCELLED",
    meta: { orderId: input.orderId, reason: input.note },
    data: { cancelledAt: now, cancelReason: input.note.slice(0, 500) },
  });
  return moveStage(tx, cancelled, "REFUNDED", "SYSTEM", {
    actorUserId: input.actorUserId,
    event: "REFUNDED",
    meta: { orderId: input.orderId, refundCents: input.refundCents },
    data: { refundedAt: now, refundedCents: input.refundCents },
  });
}
