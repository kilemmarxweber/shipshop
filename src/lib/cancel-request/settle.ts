/**
 * Colis revenu : une annulation acceptée rembourse alors le client.
 * Module à part pour être appelé depuis la livraison sans boucle d'imports.
 */
import { cancelOrderByPlatform } from "@/lib/checkout";
import { prisma, withDbRetry } from "@/lib/prisma";

export async function settleCancelReturn(orderId: string) {
  const request = await withDbRetry(() =>
    prisma.orderCancelRequest.findFirst({ where: { orderId, status: "APPROVED" } }),
  );
  if (!request?.decidedById) return false;
  await prisma.$transaction(
    (tx) =>
      cancelOrderByPlatform(tx, request.decidedById!, orderId, {
        note: `Annulation acceptée par Kwetu Shop, colis revenu : ${request.reason}`.slice(0, 500),
        restoreStock: request.restoreStock,
      }),
    { timeout: 20_000 },
  );
  return true;
}
