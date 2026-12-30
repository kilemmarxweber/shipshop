import type { Prisma } from "@/generated/prisma/client";

export const CANCEL_ACCEPTED_MESSAGE =
  "Annulation acceptée par Kwetu Shop : ce colis retourne à la boutique, il ne doit plus être remis.";

/** Une annulation acceptée bloque la remise du colis (et le paiement du vendeur). */
export async function cancelAccepted(
  db: Pick<Prisma.TransactionClient, "orderCancelRequest">,
  orderId: string,
) {
  return (await db.orderCancelRequest.count({ where: { orderId, status: "APPROVED" } })) > 0;
}
