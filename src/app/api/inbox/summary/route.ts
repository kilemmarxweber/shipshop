import { NextResponse } from "next/server";
import { shopIdsForSellerInbox } from "@/lib/conversation-access";
import { prisma, withDbRetry } from "@/lib/prisma";
import { getSession } from "@/lib/session";

export async function GET() {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }

  try {
    const shopIds = await shopIdsForSellerInbox(session.user.id);
    const unreadWhere = {
      product: { shopId: { in: shopIds } },
      userId: { not: session.user.id },
      reads: { none: { userId: session.user.id } },
    };
    const select = {
      id: true,
      body: true,
      createdAt: true,
      user: { select: { id: true, name: true, image: true } },
      product: {
        select: {
          id: true,
          title: true,
          images: true,
          shop: { select: { id: true, name: true, logoUrl: true } },
        },
      },
      reads: {
        where: { userId: session.user.id },
        select: { id: true },
      },
    } as const;

    // Liste = tous les non lus (jusqu'à 50) + les 20 plus récents.
    // L'app calcule le compteur de la cloche sur cette liste : un non-lu plus
    // ancien n'est plus compté sans jamais apparaître (ni pouvoir être lu).
    const [unreadComments, unreadRows, recentRows] = await Promise.all([
      shopIds.length
        ? withDbRetry(() => prisma.productComment.count({ where: unreadWhere }))
        : Promise.resolve(0),
      shopIds.length
        ? withDbRetry(() =>
            prisma.productComment.findMany({
              where: unreadWhere,
              orderBy: { createdAt: "desc" },
              take: 50,
              select,
            }),
          )
        : Promise.resolve([]),
      shopIds.length
        ? withDbRetry(() =>
            prisma.productComment.findMany({
              where: { product: { shopId: { in: shopIds } } },
              orderBy: { createdAt: "desc" },
              take: 20,
              select,
            }),
          )
        : Promise.resolve([]),
    ]);
    const byId = new Map(
      [...unreadRows, ...recentRows].map((row) => [row.id, row]),
    );
    const comments = [...byId.values()].sort(
      (a, b) => b.createdAt.getTime() - a.createdAt.getTime(),
    );

    return NextResponse.json({
      unreadComments,
      comments: comments.map((c) => ({
        id: c.id,
        body: c.body,
        createdAt: c.createdAt,
        unread: c.user.id !== session.user.id && c.reads.length === 0,
        user: c.user,
        product: {
          id: c.product.id,
          title: c.product.title,
          images: c.product.images,
          shop: c.product.shop,
        },
      })),
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Erreur notifications";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
