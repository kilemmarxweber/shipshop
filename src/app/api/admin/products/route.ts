import { NextResponse } from "next/server";
import type { Prisma } from "@/generated/prisma/client";
import { assertChipShopOwner } from "@/lib/kyc";
import {
    decodeTimeIdCursor,
    pageFromRows,
    parseListLimit,
    PUBLIC_PAGE_MAX,
    timeIdCursorWhere,
} from "@/lib/list-cursor";
import { prisma, withDbRetry } from "@/lib/prisma";
import { MEASURES_SELECT } from "@/lib/product-measures.server";
import { getSession } from "@/lib/session";

/**
 * Liste plateforme — tous les produits (owner / admin Kwetu Shop), par pages
 * (`cursor`). La première page donne aussi le nombre de produits par statut.
 */
export async function GET(req: Request) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }

  const { isOwner } = await assertChipShopOwner(session.user.id);
  if (!isOwner) {
    return NextResponse.json(
      { error: "Réservé à l'owner ou à un admin Kwetu Shop" },
      { status: 403 },
    );
  }

  try {
    const { searchParams } = new URL(req.url);
    const status = searchParams.get("status");
    const q = searchParams.get("q")?.trim();
    const shopId = searchParams.get("shopId");
    const limit = parseListLimit(searchParams.get("limit"), PUBLIC_PAGE_MAX);
    const cursor = decodeTimeIdCursor(searchParams.get("cursor"));

    // Recherche et curseur ont chacun leur `OR` : dans un `AND`, sinon le
    // second efface le premier et la page suivante ignore la recherche.
    const scope: Prisma.ProductWhereInput = {
      ...(shopId ? { shopId } : {}),
      ...(q
        ? {
            OR: [
              { title: { contains: q, mode: "insensitive" } },
              { description: { contains: q, mode: "insensitive" } },
              { shop: { name: { contains: q, mode: "insensitive" } } },
            ],
          }
        : {}),
    };

    const listing = withDbRetry(() =>
      prisma.product.findMany({
        where: {
          AND: [
            scope,
            status && status !== "all"
              ? { status: status as "DRAFT" | "ACTIVE" | "SOLD" | "HIDDEN" }
              : {},
            cursor ? timeIdCursorWhere(cursor) : {},
          ],
        },
        select: {
          id: true,
          title: true,
          description: true,
          priceCents: true,
          currency: true,
          quantity: true,
          status: true,
          category: true,
          images: true,
          ...MEASURES_SELECT,
          location: true,
          createdAt: true,
          shop: {
            select: {
              id: true,
              name: true,
              slug: true,
              isActive: true,
              ownerUserId: true,
              owner: { select: { id: true, name: true, email: true } },
            },
          },
          _count: { select: { orders: true, likes: true } },
        },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: limit + 1,
      }),
    );
    const counting = cursor
      ? null
      : withDbRetry(() =>
          prisma.product.groupBy({
            by: ["status"],
            where: scope,
            _count: { _all: true },
          }),
        );
    const [fetched, counted] = await Promise.all([listing, counting]);
    const sliced = pageFromRows(fetched, limit);

    return NextResponse.json({
      products: sliced.page.map((p) => {
        const { _count, ...rest } = p;
        return {
          ...rest,
          ordersCount: _count.orders,
          likesCount: _count.likes,
          canDelete: _count.orders === 0,
        };
      }),
      nextCursor: sliced.nextCursor,
      ...(counted
        ? {
            counts: Object.fromEntries(
              counted.map((row) => [row.status, row._count._all]),
            ),
          }
        : {}),
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Erreur produits admin";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
