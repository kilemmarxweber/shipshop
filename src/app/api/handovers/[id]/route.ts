import { hideSaleFees } from "@/lib/order-privacy";
import { NextResponse } from "next/server";
import { hideHandoverSecrets } from "@/lib/handover";
import { prisma, withDbRetry } from "@/lib/prisma";
import { getSession } from "@/lib/session";
import { canStaffShop } from "@/lib/shop-access";
import { ensureOrderItemQr } from "@/lib/shop-handover";

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }
  const { id } = await params;
  const handover = await withDbRetry(() =>
    prisma.shopHandover.findUnique({
      where: { id },
      include: {
        shop: {
          select: {
            id: true,
            name: true,
            slug: true,
            alwaysOpen: true,
            hoursStart: true,
            hoursEnd: true,
            workDays: true,
          },
        },
        /** Envoi vers une autre ville : le QR ne sert qu'au livreur du partenaire (DELIVERING). */
        shipment: { select: { id: true, status: true } },
        orders: {
          include: {
            product: { select: { title: true, images: true, priceCents: true } },
            pickupReceipt: true,
          },
          orderBy: { createdAt: "asc" },
        },
      },
    }),
  );
  if (!handover) {
    return NextResponse.json({ error: "QR introuvable" }, { status: 404 });
  }
  const isBuyer = handover.buyerId === session.user.id;
  // Pas « membre de l'organisation » : tous les comptes de l'app le sont.
  if (!isBuyer && !(await canStaffShop(session.user.id, handover.shopId, "orders.read"))) {
    return NextResponse.json({ error: "Accès refusé" }, { status: 403 });
  }
  const orders = await Promise.all(
    handover.orders.map(async (order) => {
      const pickupReceipt = await ensureOrderItemQr({
        orderId: order.id,
        shopId: handover.shopId,
        pickupReceipt: order.pickupReceipt,
      });
      return { ...order, pickupReceipt };
    }),
  );
  return NextResponse.json({
    handover: isBuyer
      ? { ...handover, orders: orders.map((order) => hideSaleFees(order)) }
      : {
          ...handover,
          code: "",
          qrPayload: "",
          orders: orders.map(hideHandoverSecrets),
        },
  });
}
