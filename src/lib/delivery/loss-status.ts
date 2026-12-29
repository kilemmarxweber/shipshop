import type { LossSide, LossView } from "@/lib/loss-view";
import { prisma, withDbRetry } from "@/lib/prisma";

/**
 * Dossiers de perte de ces commandes. Ni le montant ni la société : c'est
 * l'affaire de Kwetu Shop et de la société de livraison.
 */
export async function lossViews(orderIds: string[], side: LossSide): Promise<Map<string, LossView>> {
  if (!orderIds.length) return new Map();
  const claims = await withDbRetry(() =>
    prisma.lossClaim.findMany({
      where: { orderId: { in: orderIds } },
      select: {
        orderId: true,
        type: true,
        status: true,
        buyerRefundedAt: true,
        settledAt: true,
        replacementOrderId: true,
        order: { select: { shopId: true } },
        replacementOrder: { select: { shopId: true } },
      },
    }),
  );
  return new Map(
    claims.map((claim) => {
      // Racheté ailleurs : la première boutique ne voit pas la commande d'une autre.
      const own = side === "BUYER" || claim.replacementOrder?.shopId === claim.order.shopId;
      const refunded = claim.status === "REFUNDED" || Boolean(claim.buyerRefundedAt);
      const view: LossView = {
        type: claim.type,
        state: claim.status === "REPLACED" ? "REPLACED" : refunded ? "REFUNDED" : "OPEN",
        replacementOrderId: own ? claim.replacementOrderId : null,
        ...(side === "SHOP" ? { paid: Boolean(claim.settledAt) } : {}),
      };
      return [claim.orderId, view];
    }),
  );
}
