import { hideSaleFees } from "@/lib/order-privacy";
import { NextResponse } from "next/server";
import { withSettlements } from "@/lib/seller-fees";
import { cancelOrder } from "@/lib/checkout";
import { buyerNote, cleanEventNote } from "@/lib/delivery/event-note";
import { lossViews } from "@/lib/delivery/loss-status";
import { TRACKED_STAGES, currentStage } from "@/lib/delivery/stages";
import { cartOfOrder } from "@/lib/cart-handover";
import { hideHandoverSecrets } from "@/lib/handover";
import { canStaffShop } from "@/lib/shop-access";
import { ensureOrderItemQr } from "@/lib/shop-handover";
import { reachablePhone } from "@/lib/phone";
import { prisma, withDbRetry } from "@/lib/prisma";
import { estimateWeight } from "@/lib/product-measures";
import { getSession } from "@/lib/session";
import { shipmentOfHandover } from "@/lib/shipments/service";
import { ORDER_LOTS } from "@/lib/lots/lots.server";

async function canViewOrder(userId: string, orderId: string) {
  const order = await withDbRetry(() =>
    prisma.order.findUnique({
      where: { id: orderId },
      include: {
        product: true,
        shop: true,
        // Jamais les pièces d'identité, l'e-mail ni la société du livreur.
        courier: {
          select: {
            id: true,
            name: true,
            firstName: true,
            phone: true,
            address: true,
            lat: true,
            lng: true,
            lastLat: true,
            lastLng: true,
            lastSeenAt: true,
            userId: true,
          },
        },
        pickupReceipt: true,
        handover: {
          include: {
            orders: {
              include: {
                product: {
                  select: { title: true, images: true, weightGrams: true },
                },
                pickupReceipt: {
                  select: { scannedAt: true, redeemedAt: true },
                },
              },
              orderBy: { createdAt: "asc" },
            },
          },
        },
        zone: true,
        // Remboursement après remise décidé par l'équipe Kwetu Shop.
        supportRefund: {
          select: {
            status: true,
            refundCents: true,
            shippingRefundCents: true,
            sellerDueCents: true,
            currency: true,
            dueDeadline: true,
            refundedAt: true,
            createdAt: true,
          },
        },
        deliveryEvents: {
          orderBy: { createdAt: "asc" },
          include: { actor: { select: { id: true, name: true } } },
        },
        buyer: { select: { id: true, name: true, phone: true, email: true } },
        // Traçabilité : lots (numéro, péremption) des unités vendues.
        lots: ORDER_LOTS,
      },
    }),
  );
  if (!order) return null;
  if (order.buyerId === userId) return order;
  if (order.courier?.userId === userId) return order;
  if (await canStaffShop(userId, order.shopId, "orders.read")) return order;
  return null;
}

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }

  const { id } = await params;
  const order = await canViewOrder(session.user.id, id);
  if (!order) {
    return NextResponse.json({ error: "Commande introuvable" }, { status: 404 });
  }
  const receipt = await ensureOrderItemQr({
    orderId: order.id,
    shopId: order.shopId,
    pickupReceipt: order.pickupReceipt,
  });
  // L'acheteur ne voit la position du livreur que pendant la course active.
  const isBuyer =
    order.buyerId === session.user.id &&
    order.courier?.userId !== session.user.id;
  const tracked =
    TRACKED_STAGES.has(currentStage(order)) && !order.trackingEndedAt;
  const courier =
    order.courier && isBuyer
      ? {
          ...order.courier,
          address: null,
          userId: null,
          lat: tracked ? order.courier.lat : null,
          lng: tracked ? order.courier.lng : null,
          lastLat: tracked ? order.courier.lastLat : null,
          lastLng: tracked ? order.courier.lastLng : null,
        }
      : order.courier;
  // Remboursement : pour l'acheteur et la boutique, pas pour le livreur ; ce
  // que doit la boutique n'est montré qu'à elle.
  const courierOnly = order.courier?.userId === session.user.id;
  const supportRefund =
    order.supportRefund && !courierOnly
      ? {
          ...order.supportRefund,
          sellerDueCents: isBuyer ? null : order.supportRefund.sellerDueCents,
        }
      : null;
  // Colis : les articles remis ensemble, sans ceux annulés ou remboursés.
  const parcel = (
    order.handover?.orders.length ? order.handover.orders : [order]
  ).filter((item) => item.status !== "CANCELLED" && item.status !== "REFUNDED");
  const safe = {
    ...order,
    estimatedWeight: estimateWeight(
      parcel.map((item) => ({
        weightGrams: item.product.weightGrams,
        quantity: item.quantity,
      })),
    ),
    supportRefund,
    /** Colis déclaré perdu ou abîmé (client et boutique) ; null sinon. */
    loss:
      order.courierPickedUpAt && !courierOnly
        ? ((await lossViews([order.id], isBuyer ? "BUYER" : "SHOP")).get(order.id) ?? null)
        : null,
    courier,
    deliveryEvents: order.deliveryEvents.map((event) => ({
      ...event,
      note: event.note && (isBuyer ? buyerNote : cleanEventNote)(event.note),
    })),
    /** Colis pour une autre ville (client, boutique, équipe) ; null sinon. */
    shipment: await shipmentOfHandover(session.user.id, order.handoverId),
    buyer: { ...order.buyer, phone: reachablePhone(order.buyer.phone) },
  };
  const complete = receipt ? { ...safe, pickupReceipt: receipt } : safe;
  // La part Kwetu Shop n'est envoyée qu'à la boutique (rôles qui voient les
  // montants), jamais sur son propre achat.
  const isSeller =
    order.buyerId !== session.user.id && (await canStaffShop(session.user.id, order.shopId, "sales.read"));
  const full = isSeller ? (await withSettlements([complete]))[0] : hideSaleFees(complete);
  return NextResponse.json({
    order:
      order.buyerId === session.user.id
        ? { ...full, checkoutId: await cartOfOrder(order.id, order.buyerId) }
        : hideHandoverSecrets(full),
  });
}

export async function DELETE(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }

  try {
    const { id } = await params;
    const result = await withDbRetry(() =>
      prisma.$transaction((tx) => cancelOrder(tx, session.user.id, id)),
    );
    return NextResponse.json({
      order: hideSaleFees(result.order),
      balanceCents: result.balanceCents,
      refundCents: result.refundCents,
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Annulation impossible";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
