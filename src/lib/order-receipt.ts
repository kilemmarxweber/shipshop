import type { Prisma } from "@/generated/prisma/client";
import { releaseEscrowToSeller } from "@/lib/checkout";

/** Réception confirmée par le client : commande terminée, vendeur payé. */
export async function confirmReceiptInTx(
  tx: Prisma.TransactionClient,
  order: { id: string; fulfillmentType: "PICKUP" | "DELIVERY"; pickupReceiptId: string },
  buyerId: string,
) {
  const status = order.fulfillmentType === "PICKUP" ? ("PICKED_UP" as const) : ("DELIVERED" as const);
  await tx.pickupReceipt.update({
    where: { id: order.pickupReceiptId },
    data: { redeemedAt: new Date() },
  });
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
