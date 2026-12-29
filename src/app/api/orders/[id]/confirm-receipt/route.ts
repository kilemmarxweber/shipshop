import { hideSaleFees } from "@/lib/order-privacy";
import { NextResponse } from "next/server";
import { notifyOrderEvent } from "@/lib/messaging/notify";
import { confirmReceiptInTx } from "@/lib/order-receipt";
import { prisma, withDbRetry } from "@/lib/prisma";
import { getSession } from "@/lib/session";
import { hasShipment, SHIPMENT_ORDER_ERROR } from "@/lib/shipments/plan";

/**
 * Étape 2 — le client confirme la réception dans Kwetu Shop.
 * C’est seulement ici que le statut passe à DELIVERED / PICKED_UP.
 */
export async function POST(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }

  const { id } = await params;

  try {
    const order = await withDbRetry(() =>
      prisma.order.findUnique({
        where: { id },
        include: { pickupReceipt: true },
      }),
    );
    if (!order || !order.pickupReceipt) {
      return NextResponse.json(
        { error: "Commande ou reçu introuvable" },
        { status: 404 },
      );
    }
    if (order.buyerId !== session.user.id) {
      return NextResponse.json(
        {
          error:
            "Connectez-vous avec le compte acheteur qui a payé cette commande pour confirmer la réception.",
        },
        { status: 403 },
      );
    }
    if (await hasShipment(order.handoverId)) {
      return NextResponse.json({ error: SHIPMENT_ORDER_ERROR }, { status: 409 });
    }
    if (order.pickupReceipt.redeemedAt) {
      return NextResponse.json(
        { error: "Réception déjà confirmée", alreadyRedeemed: true },
        { status: 409 },
      );
    }
    if (!order.pickupReceipt.scannedAt && order.status !== "AWAITING_CONFIRM") {
      return NextResponse.json(
        {
          error:
            "Le vendeur doit d’abord scanner votre QR. Présentez-le, puis confirmez ici.",
        },
        { status: 400 },
      );
    }
    if (
      order.status === "CANCELLED" ||
      order.status === "REFUNDED" ||
      order.status === "FAILED"
    ) {
      return NextResponse.json(
        {
          error:
            order.status === "FAILED"
              ? "Livraison échouée : rien à confirmer. Contactez la boutique."
              : `Commande ${order.status === "CANCELLED" ? "annulée" : "remboursée"} : rien à confirmer.`,
        },
        { status: 400 },
      );
    }

    const nextStatus =
      order.fulfillmentType === "PICKUP" ? "PICKED_UP" : "DELIVERED";

    const pickupReceiptId = order.pickupReceipt.id;
    const updated = await withDbRetry(() =>
      prisma.$transaction((tx) =>
        confirmReceiptInTx(tx, { ...order, pickupReceiptId }, session.user.id),
      ),
    );

    void notifyOrderEvent(
      order.id,
      nextStatus === "PICKED_UP" ? "PICKED_UP" : "DELIVERED",
    ).catch(console.error);

    return NextResponse.json({
      order: hideSaleFees(updated),
      status: nextStatus,
      message:
        nextStatus === "PICKED_UP"
          ? "Retrait confirmé — le vendeur est payé"
          : "Livraison confirmée — le vendeur est payé",
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Confirmation impossible";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
