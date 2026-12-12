/**
 * Noyau ShipDeal 2.0 partagé par le service et les crochets du moteur de
 * commandes. N'importe ni checkout.ts ni shipdeal.ts (pas de cycle).
 */
import type {
  Prisma,
  ShipDeal,
  ShipDealEventType,
} from "@/generated/prisma/client";
import {
  assertStageTransition,
  isPreorderStage,
  type PreorderActor,
  type PreorderStage,
} from "./stages";

export type Tx = Prisma.TransactionClient;

export type PreorderError = Error & { code: string; status: number };

export function preorderError(
  message: string,
  code: string,
  status = 400,
): PreorderError {
  const err = new Error(message) as PreorderError;
  err.code = code;
  err.status = status;
  return err;
}

/** Verrou de ligne (UPDATE), même méthode que `lockWallet`. */
export async function lockShipDeal(tx: Tx, id: string) {
  await tx.shipDeal.update({
    where: { id },
    data: { updatedAt: new Date() },
    select: { id: true },
  });
  return tx.shipDeal.findUniqueOrThrow({ where: { id } });
}

export async function lockSupply(tx: Tx, id: string) {
  await tx.shipDealSupply.update({
    where: { id },
    data: { updatedAt: new Date() },
    select: { id: true },
  });
  return tx.shipDealSupply.findUniqueOrThrow({ where: { id } });
}

export async function addEvent(
  tx: Tx,
  input: {
    shipDealId: string;
    type: ShipDealEventType;
    actorUserId?: string | null;
    meta?: Prisma.InputJsonValue;
  },
) {
  return tx.shipDealEvent.create({
    data: {
      shipDealId: input.shipDealId,
      type: input.type,
      actorUserId: input.actorUserId ?? null,
      meta: input.meta ?? {},
    },
  });
}

export function currentStage(deal: Pick<ShipDeal, "stage" | "mode">) {
  if (deal.mode !== "PREORDER" || !isPreorderStage(deal.stage)) {
    throw preorderError("Ce n'est pas une précommande payée", "NOT_PREORDER", 409);
  }
  return deal.stage;
}

/**
 * Seul point d'écriture de `ShipDeal.stage` : transition vérifiée (étape de
 * départ + rôle), horodatage et événement d'historique dans la même
 * transaction.
 */
export async function moveStage(
  tx: Tx,
  deal: Pick<ShipDeal, "id" | "stage" | "mode">,
  to: PreorderStage,
  actor: PreorderActor,
  opts: {
    actorUserId?: string | null;
    event?: ShipDealEventType;
    meta?: Record<string, unknown>;
    data?: Prisma.ShipDealUpdateInput;
  } = {},
) {
  const from = currentStage(deal);
  assertStageTransition(from, to, actor);
  const updated = await tx.shipDeal.update({
    where: { id: deal.id },
    data: { ...opts.data, stage: to, stageAt: new Date() },
  });
  if (opts.event) {
    await addEvent(tx, {
      shipDealId: deal.id,
      type: opts.event,
      actorUserId: opts.actorUserId,
      meta: { from, to, by: actor, ...(opts.meta ?? {}) } as Prisma.InputJsonValue,
    });
  }
  return updated;
}

/**
 * Libère toutes les unités attribuées à une précommande (annulation,
 * remboursement) : elles redeviennent disponibles pour une autre précommande
 * ou pour le stock libre. Les lignes restent (statut RELEASED) pour l'audit.
 */
export async function releaseAllAllocations(
  tx: Tx,
  input: { shipDealId: string; actorUserId?: string | null; reason: string },
) {
  const active = await tx.shipDealAllocation.findMany({
    where: { shipDealId: input.shipDealId, status: "ACTIVE" },
  });
  let released = 0;
  for (const allocation of active) {
    await lockSupply(tx, allocation.supplyId);
    await tx.shipDealAllocation.update({
      where: { id: allocation.id },
      data: {
        status: "RELEASED",
        releasedAt: new Date(),
        releasedByUserId: input.actorUserId ?? null,
        releaseReason: input.reason,
      },
    });
    await tx.shipDealSupply.update({
      where: { id: allocation.supplyId },
      data: { allocatedQty: { decrement: allocation.quantity } },
    });
    released += allocation.quantity;
  }
  if (released > 0) {
    await tx.shipDeal.update({
      where: { id: input.shipDealId },
      data: { allocatedQty: { decrement: released } },
    });
    await addEvent(tx, {
      shipDealId: input.shipDealId,
      type: "DEALLOCATED",
      actorUserId: input.actorUserId,
      meta: { released, reason: input.reason },
    });
  }
  return released;
}
