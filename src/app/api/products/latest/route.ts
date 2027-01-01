import { NextResponse } from "next/server";
import { prisma, withDbRetry } from "@/lib/prisma";
import { enforceApiSecurity } from "@/lib/security";
import { getSession } from "@/lib/session";
import { OPEN_SHOP } from "@/lib/shop-open";
import { mediaCoverUrl } from "@/lib/media";

/** Dernières annonces actives — flash nouveautés (léger). */
export async function GET(req: Request) {
  try {
    const session = await getSession();
    const blocked = await enforceApiSecurity({
      request: req,
      bucket: "catalog",
      session,
    });
    if (blocked) return blocked;
    const products = await withDbRetry(() =>
      prisma.product.findMany({
        where: { status: "ACTIVE", quantity: { gt: 0 }, wantedRequestId: null, shop: OPEN_SHOP },
        orderBy: { createdAt: "desc" },
        take: 8,
        select: {
          id: true,
          title: true,
          priceCents: true,
          currency: true,
          createdAt: true,
          images: true,
          shop: {
            select: {
              id: true,
              name: true,
              slug: true,
              logoUrl: true,
              ownerUserId: true,
            },
          },
        },
      }),
    );

    return NextResponse.json({
      products: products.map((p) => ({
        id: p.id,
        title: p.title,
        priceCents: p.priceCents,
        currency: p.currency,
        createdAt: p.createdAt,
        cover: mediaCoverUrl(p.images),
        shop: p.shop,
      })),
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Erreur nouveautés";
    return NextResponse.json({ error: message, products: [] }, { status: 500 });
  }
}
