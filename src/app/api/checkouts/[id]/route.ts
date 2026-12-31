import { mediaCoverUrl } from "@/lib/media";
import { variantLabel } from "@/lib/cart-variant";
import { orderOptions } from "@/lib/options/options";
import { NextResponse } from "next/server";
import { cartCode, cartOrderIds, cartQrPayload } from "@/lib/cart-handover";
import { checkoutProgress, checkoutReference } from "@/lib/checkout-record";
import { checkoutTracking } from "@/lib/delivery/checkout-tracking";
import { currentStage, STAGE_LABEL_FR } from "@/lib/delivery/stages";
import { HANDOVER_CLOSED_STATUSES } from "@/lib/handover";
import { prisma, withDbRetry } from "@/lib/prisma";
import { getSession } from "@/lib/session";
import { ORDER_LOTS } from "@/lib/lots/lots.server";
import { dayKey } from "@/lib/lots/lots";

/** Facture d'un panier : un seul QR, les articles rangés par boutique. Acheteur seul. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }
  const { id } = await params;
  const ids = await cartOrderIds(id);
  const orders = await withDbRetry(() =>
    prisma.order.findMany({
      where: { id: { in: ids }, buyerId: session.user.id },
      orderBy: { createdAt: "asc" },
      select: {
        id: true,
        status: true,
        createdAt: true,
        fulfillmentType: true,
        deliveryStage: true,
        courierId: true,
        etaAt: true,
        productCents: true,
        shippingCents: true,
        totalCents: true,
        optionColor: true,
        optionSize: true,
        selectedOptions: true,
        optionsCents: true,
        buyerNote: true,
        lots: ORDER_LOTS,
        product: { select: { title: true, images: true, currency: true } },
        shop: { select: { id: true, name: true, city: { select: { name: true } } } },
        pickupReceipt: { select: { scannedAt: true, redeemedAt: true } },
        parcelLabel: { select: { groupId: true, scannedAt: true } },
        handover: { select: { code: true, shipment: { select: { id: true } } } },
      },
    }),
  );
  if (orders.length === 0) {
    return NextResponse.json({ error: "Facture introuvable" }, { status: 404 });
  }

  const closed = HANDOVER_CLOSED_STATUSES as readonly string[];
  // Un article scanné n'a plus besoin du QR : il attend la confirmation.
  const open = orders.some(
    (o) => !o.pickupReceipt?.redeemedAt && !o.pickupReceipt?.scannedAt && !closed.includes(o.status),
  );
  const byShop = new Map<string, typeof orders>();
  for (const order of orders) {
    byShop.set(order.shop.id, [...(byShop.get(order.shop.id) ?? []), order]);
  }

  // Colis numérotés pour le client ; jamais leur jeton ni leur référence.
  const parcels = new Map<string, number>();
  const parcelOf = (order: (typeof orders)[number]) => {
    if (order.fulfillmentType !== "DELIVERY") return null;
    const key = order.parcelLabel?.groupId ?? order.id;
    if (!parcels.has(key)) parcels.set(key, parcels.size + 1);
    return parcels.get(key)!;
  };

  const tracking = await checkoutTracking(session.user.id, id);

  return NextResponse.json({
    checkout: {
      ...tracking,
      id,
      reference: checkoutReference(id),
      progress: checkoutProgress(orders),
      createdAt: orders[0].createdAt,
      // Plus rien à remettre : plus de QR.
      code: open ? cartCode(id) : "",
      qrPayload: open ? cartQrPayload(id) : "",
      shops: [...byShop.values()].map((list) => ({
        id: list[0].shop.id,
        name: list[0].shop.name,
        city: list[0].shop.city?.name ?? null,
        /** Code à dicter à cette boutique si sa caméra ne lit pas le QR. */
        code: list[0].handover?.code ?? "",
        orders: list.map((o) => ({
          id: o.id,
          title: [o.product.title, variantLabel(o)].filter(Boolean).join(" · "),
          /** Accompagnements et suppléments choisis (prix compris dans productCents). */
          options: orderOptions(o.selectedOptions).map(({ name, priceCents }) => ({ name, priceCents })),
          buyerNote: o.buyerNote,
          /** Lots vendus (numéro, péremption « AAAA-MM-JJ »), traçabilité. */
          lots: o.lots.map((lot) => ({ lotNumber: lot.lotNumber, expiresOn: dayKey(lot.expiresOn), quantity: lot.quantity })),
          image: mediaCoverUrl(o.product.images),
          currency: o.product.currency,
          fulfillmentType: o.fulfillmentType,
          status: o.status,
          productCents: o.productCents,
          shippingCents: o.shippingCents,
          totalCents: o.totalCents,
          scanned: Boolean(o.pickupReceipt?.scannedAt),
          parcel: parcelOf(o),
          collected: Boolean(o.parcelLabel?.scannedAt),
          received: Boolean(o.pickupReceipt?.redeemedAt),
          /** Envoi vers une autre ville : suivi dans « Expéditions ». */
          shipment: Boolean(o.handover?.shipment),
          /** Étape de la livraison à domicile ; null : retrait en boutique ou envoi. */
          stage: o.fulfillmentType === "DELIVERY" && !o.handover?.shipment ? STAGE_LABEL_FR[currentStage(o)] : null,
          etaAt: o.pickupReceipt?.redeemedAt || closed.includes(o.status) ? null : o.etaAt,
        })),
      })),
    },
  });
}
