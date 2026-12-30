import type { Prisma } from "@/generated/prisma/client";

/**
 * Trace d'un ajout ou d'une correction de stock faite par la boutique, pour le
 * rapport des entrées et sorties. Les ventes ne passent pas ici : elles se
 * lisent dans les commandes.
 */
export async function logStockChange(
  db: Pick<Prisma.TransactionClient, "stockMovement">,
  input: {
    shopId: string;
    productId: string;
    /** Unités ajoutées (positif) ou retirées (négatif). */
    delta: number;
    actorUserId?: string | null;
    note: string;
  },
) {
  if (!Number.isInteger(input.delta) || input.delta === 0) return;
  await db.stockMovement.create({
    data: {
      shopId: input.shopId,
      productId: input.productId,
      kind: "ADJUSTMENT",
      pool: "FREE",
      quantity: input.delta,
      actorUserId: input.actorUserId ?? null,
      note: input.note,
    },
  });
}
