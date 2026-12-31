import { NextResponse } from "next/server";
import { z } from "zod";
import { checkoutReference } from "@/lib/checkout-record";
import { parseCollectPayload } from "@/lib/collect";
import { DeliveryError } from "@/lib/delivery/service";
import { prisma, withDbRetry } from "@/lib/prisma";
import { getSession } from "@/lib/session";
import { canStaffShop } from "@/lib/shop-access";
import { receiveCollected } from "@/lib/shipments/collect-run";

const schema = z.union([
  z.object({ qr: z.string().min(1).max(200) }),
  // Étiquette (QR ou code SS-…) d'un colis apporté d'une autre boutique.
  z.object({ label: z.string().min(1).max(200) }),
]);

const refuse = (status: number, error: string) => NextResponse.json({ error }, { status });

/**
 * La boutique scanne le QR de collecte d'un livreur : qui il est, et les colis
 * de SA boutique à lui remettre. Rien des autres boutiques n'est renvoyé.
 *
 * Envoi groupé : la boutique qui expédie scanne aussi l'étiquette des colis
 * que le livreur lui apporte.
 */
export async function POST(req: Request) {
  const session = await getSession();
  if (!session) return refuse(401, "Non authentifié");

  const body = schema.safeParse(await req.json().catch(() => null));
  if (body.success && "label" in body.data) {
    try {
      return NextResponse.json({ received: await receiveCollected({ userId: session.user.id, scan: body.data.label }) });
    } catch (error) {
      if (error instanceof DeliveryError) return refuse(error.status, error.message);
      throw error;
    }
  }
  const scan = body.success && "qr" in body.data ? parseCollectPayload(body.data.qr) : null;
  if (!scan) return refuse(400, "Ce QR n'est pas un QR de collecte Kuetu Shop");

  const [rows, courier] = await withDbRetry(() =>
    Promise.all([
      prisma.order.findMany({
        where: {
          checkoutId: scan.checkoutId,
          status: { notIn: ["CANCELLED", "REFUNDED", "FAILED"] },
          OR: [
            { courierId: scan.courierId, fulfillmentType: "DELIVERY" },
            // Collecte avant un envoi vers une autre ville.
            { collectMission: { courierId: scan.courierId, refundedAt: null } },
          ],
        },
        orderBy: { createdAt: "asc" },
        select: {
          id: true,
          shopId: true,
          status: true,
          quantity: true,
          optionColor: true,
          optionSize: true,
          collectMissionId: true,
          courierId: true,
          product: { select: { title: true } },
          shop: { select: { name: true } },
          parcelLabel: { select: { readyAt: true, scannedAt: true, collectedAt: true } },
        },
      }),
      prisma.courier.findUnique({
        where: { id: scan.courierId },
        select: { name: true, phone: true, passportPhotoUrl: true, archivedAt: true, company: { select: { legalName: true } } },
      }),
    ]),
  );
  const mine = new Set<string>();
  for (const shopId of new Set(rows.map((row) => row.shopId))) {
    if (await canStaffShop(session.user.id, shopId)) mine.add(shopId);
  }
  const orders = rows.filter((row) => mine.has(row.shopId));
  if (!orders.length || !courier || courier.archivedAt) {
    return refuse(403, "Ce livreur n'a rien à retirer dans votre Business");
  }
  const taken = (row: (typeof orders)[number]) =>
    Boolean(row.courierId === scan.courierId ? row.parcelLabel?.scannedAt : row.parcelLabel?.collectedAt);
  const waiting = orders.filter((row) => !taken(row));
  if (waiting.length === 0) {
    return refuse(409, "Les colis de votre Business ont déjà été récupérés");
  }

  await withDbRetry(() =>
    prisma.deliveryEvent.createMany({
      data: waiting.map((row) => ({
        orderId: row.id,
        status: row.status,
        note: "Livreur vérifié par le Business (QR de collecte)",
        actorUserId: session.user.id,
      })),
    }),
  );

  return NextResponse.json({
    reference: checkoutReference(scan.checkoutId),
    courier: {
      name: courier.name,
      phone: courier.phone,
      photo: courier.passportPhotoUrl,
      company: courier.company?.legalName ?? null,
    },
    parcels: orders.map((row) => ({
      orderId: row.id,
      shop: row.shop.name,
      title: row.product.title,
      quantity: row.quantity,
      options: [row.optionColor, row.optionSize].filter(Boolean).join(" · ") || null,
      ready: Boolean(row.parcelLabel?.readyAt),
      collected: taken(row),
    })),
  });
}
