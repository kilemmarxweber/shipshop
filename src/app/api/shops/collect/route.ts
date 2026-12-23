import { NextResponse } from "next/server";
import { z } from "zod";
import { checkoutReference } from "@/lib/checkout-record";
import { parseCollectPayload } from "@/lib/collect";
import { prisma, withDbRetry } from "@/lib/prisma";
import { getSession } from "@/lib/session";
import { canStaffShop } from "@/lib/shop-access";

const schema = z.object({ qr: z.string().min(1).max(200) });

const refuse = (status: number, error: string) => NextResponse.json({ error }, { status });

/**
 * La boutique scanne le QR de collecte d'un livreur : qui il est, et les colis
 * de SA boutique à lui remettre. Rien des autres boutiques n'est renvoyé.
 */
export async function POST(req: Request) {
  const session = await getSession();
  if (!session) return refuse(401, "Non authentifié");

  const body = schema.safeParse(await req.json().catch(() => null));
  const scan = body.success ? parseCollectPayload(body.data.qr) : null;
  if (!scan) return refuse(400, "Ce QR n'est pas un QR de collecte ShipShop");

  const rows = await withDbRetry(() =>
    prisma.order.findMany({
      where: {
        checkoutId: scan.checkoutId,
        courierId: scan.courierId,
        fulfillmentType: "DELIVERY",
        status: { notIn: ["CANCELLED", "REFUNDED", "FAILED"] },
      },
      orderBy: { createdAt: "asc" },
      select: {
        id: true,
        shopId: true,
        status: true,
        quantity: true,
        optionColor: true,
        optionSize: true,
        product: { select: { title: true } },
        shop: { select: { name: true } },
        parcelLabel: { select: { readyAt: true, scannedAt: true } },
        courier: {
          select: { name: true, phone: true, passportPhotoUrl: true, archivedAt: true, company: { select: { legalName: true } } },
        },
      },
    }),
  );
  const mine = new Set<string>();
  for (const shopId of new Set(rows.map((row) => row.shopId))) {
    if (await canStaffShop(session.user.id, shopId)) mine.add(shopId);
  }
  const orders = rows.filter((row) => mine.has(row.shopId));
  const courier = orders[0]?.courier;
  if (!courier || courier.archivedAt) {
    return refuse(403, "Ce livreur n'a rien à retirer dans votre boutique");
  }
  const waiting = orders.filter((row) => !row.parcelLabel?.scannedAt);
  if (waiting.length === 0) {
    return refuse(409, "Les colis de votre boutique ont déjà été récupérés");
  }

  await withDbRetry(() =>
    prisma.deliveryEvent.createMany({
      data: waiting.map((row) => ({
        orderId: row.id,
        status: row.status,
        note: "Livreur vérifié par la boutique (QR de collecte)",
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
      collected: Boolean(row.parcelLabel?.scannedAt),
    })),
  });
}
