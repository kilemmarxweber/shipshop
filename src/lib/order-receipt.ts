import type { Prisma } from "@/generated/prisma/client";
import { CANCEL_ACCEPTED_MESSAGE, cancelAccepted } from "@/lib/cancel-request/guard";
import { releaseEscrowToSeller } from "@/lib/checkout";

/** Réception confirmée par le client : commande terminée, vendeur payé. */
export async function confirmReceiptInTx(
  tx: Prisma.TransactionClient,
  order: { id: string; fulfillmentType: "PICKUP" | "DELIVERY"; pickupReceiptId: string },
  buyerId: string,
) {
  const status = order.fulfillmentType === "PICKUP" ? ("PICKED_UP" as const) : ("DELIVERED" as const);
  // La ligne commande d'abord : même verrou que l'annulation. Une seule
  // confirmation passe, et jamais sur une commande remboursée entre-temps.
  const open = await tx.order.updateMany({
    where: { id: order.id, status: { notIn: ["CANCELLED", "REFUNDED", "FAILED"] } },
    data: { updatedAt: new Date() },
  });
  // Annulation acceptée : le vendeur n'est pas payé pour un colis qui revient.
  if (await cancelAccepted(tx, order.id)) throw new Error(CANCEL_ACCEPTED_MESSAGE);
  const claimed = open.count
    ? await tx.pickupReceipt.updateMany({
        where: { id: order.pickupReceiptId, redeemedAt: null },
        data: { redeemedAt: new Date() },
      })
    : { count: 0 };
  if (claimed.count !== 1) {
    throw new Error("Réception déjà confirmée ou commande close");
  }
  const updated = await tx.order.update({
    where: { id: order.id },
    data: { status },
    include: {
      pickupReceipt: true,
      product: { select: { title: true, images: true } },
      shop: { select: { id: true, name: true } },
    },
  });
  await tx.deliveryEvent.create({
    data: {
      orderId: order.id,
      status,
      note: "Réception confirmée — vendeur payé",
      actorUserId: buyerId,
    },
  });
  await releaseEscrowToSeller(tx, order.id);
  return updated;
}
