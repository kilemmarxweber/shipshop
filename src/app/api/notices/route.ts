import { NextResponse } from "next/server";
import { z } from "zod";
import { dictionaries } from "@/lib/i18n/dictionaries";
import { categoryFromHref } from "@/lib/notify/routing";
import { orderStep } from "@/lib/order-step";
import { prisma, withDbRetry } from "@/lib/prisma";
import { getSession } from "@/lib/session";
import { SHIPMENT_SHORT_LABEL } from "@/lib/shipments/rules";

const PAGE = 30;

/**
 * Centre de notifications (cloche).
 * - `GET ?cursor=<id>` : page suivante des alertes enregistrées.
 * - Chaque alerte porte sa `category` (messages, orders, delivery, shops,
 *   promotions, sponsored, recommendations, shopstreak, security).
 * - Les commandes en cours sont ajoutées en tête (1re page seulement).
 */
export async function GET(req: Request) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }
  const cursor = new URL(req.url).searchParams.get("cursor");

  const rows =
    typeof prisma.appNotice?.findMany === "function"
      ? await withDbRetry(() =>
          prisma.appNotice.findMany({
            where: { userId: session.user.id, deletedAt: null },
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
            take: PAGE + 1,
            ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
          }),
        )
      : [];
  const hasMore = rows.length > PAGE;
  const stored = rows.slice(0, PAGE).map((n) => ({
    id: n.id,
    title: n.title,
    body: n.body,
    href: n.href,
    readAt: n.readAt,
    createdAt: n.createdAt,
    category: n.category ?? categoryFromHref(n.href),
  }));

  const pending = cursor
    ? []
    : await withDbRetry(() =>
        prisma.order.findMany({
          where: {
            buyerId: session.user.id,
            status: {
              in: [
                "PAID",
                "ASSIGNED",
                "FULFILLING",
                "OUT_FOR_DELIVERY",
                "READY_FOR_PICKUP",
                "AWAITING_CONFIRM",
              ],
            },
          },
          include: {
            product: { select: { title: true, images: true } },
            shop: { select: { name: true } },
            handover: { select: { shipment: { select: { status: true } } } },
          },
          orderBy: { createdAt: "desc" },
          take: 20,
        }),
      );

  const pendingNotices = pending.map((order) => ({
    id: `order-${order.id}`,
    // Mêmes mots que la liste et la page : `status` seul disait « Livreur en
    // route » pour une livraison échouée.
    title:
      order.status === "AWAITING_CONFIRM"
        ? "Confirmer la réception"
        : order.handover?.shipment && ["PAID", "OUT_FOR_DELIVERY"].includes(order.status)
          ? SHIPMENT_SHORT_LABEL[order.handover.shipment.status]
          : dictionaries.fr.orderStatus[orderStep(order)],
    body: `${order.shop.name} · ${order.product.title}`,
    href: `/orders/${order.id}`,
    readAt: null as Date | null,
    createdAt: order.createdAt,
    category: order.status === "OUT_FOR_DELIVERY" ? "delivery" : "orders",
    /** Rappel permanent tant que la commande est en cours (non supprimable). */
    pinned: true,
    orderId: order.id,
    status: order.status,
    product: order.product,
    shop: order.shop,
  }));

  const seen = new Set(pendingNotices.map((n) => n.href));
  const notices = [
    ...pendingNotices,
    ...stored.filter((n) => !n.href || !seen.has(n.href)),
  ];
  // Pastille : alertes enregistrées non lues (les rappels de commandes en
  // cours sont affichés à part et ne comptent pas).
  const unread =
    typeof prisma.appNotice?.count === "function"
      ? await withDbRetry(() =>
          prisma.appNotice.count({
            where: { userId: session.user.id, deletedAt: null, readAt: null },
          }),
        )
      : stored.filter((n) => !n.readAt).length;
  return NextResponse.json({
    notices,
    unread,
    nextCursor: hasMore ? stored[stored.length - 1]?.id ?? null : null,
  });
}

const idsSchema = z.object({
  ids: z.array(z.string().min(1).max(64)).max(200).optional(),
  all: z.boolean().optional(),
});

/** Marque comme lu : `{ ids }` ou `{ all: true }`. */
export async function POST(req: Request) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }
  const parsed = idsSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json({ error: "Requête invalide" }, { status: 400 });
  }
  const { ids = [], all } = parsed.data;
  const realIds = ids.filter((id) => !id.startsWith("order-"));
  if (all || realIds.length) {
    await withDbRetry(() =>
      prisma.appNotice.updateMany({
        where: {
          userId: session.user.id,
          readAt: null,
          ...(all ? {} : { id: { in: realIds } }),
        },
        data: { readAt: new Date() },
      }),
    );
  }
  return NextResponse.json({ ok: true });
}

/** Supprime (masque) des alertes : `{ ids }`. L'historique est conservé. */
export async function DELETE(req: Request) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }
  const parsed = idsSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json({ error: "Requête invalide" }, { status: 400 });
  }
  const realIds = (parsed.data.ids ?? []).filter((id) => !id.startsWith("order-"));
  if (realIds.length) {
    const now = new Date();
    await withDbRetry(() =>
      prisma.appNotice.updateMany({
        where: { userId: session.user.id, id: { in: realIds } },
        data: { deletedAt: now, readAt: now },
      }),
    );
  }
  return NextResponse.json({ ok: true });
}
