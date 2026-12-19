import { prisma, withDbRetry } from "@/lib/prisma";

export type FavoriteInfo = { mine: Set<string>; counts: Map<string, number> };

/**
 * Favoris d'une page d'articles : ceux du visiteur et leur nombre.
 * Information secondaire : une erreur ici ne doit jamais couper le fil.
 */
export async function loadFavoriteInfo(
  userId: string | null | undefined,
  productIds: string[],
): Promise<FavoriteInfo> {
  const empty: FavoriteInfo = { mine: new Set(), counts: new Map() };
  if (!productIds.length) return empty;
  try {
    const [mine, counts] = await withDbRetry(() =>
      Promise.all([
        userId
          ? prisma.productFavorite.findMany({
              where: { userId, productId: { in: productIds } },
              select: { productId: true },
            })
          : [],
        prisma.productFavorite.groupBy({
          by: ["productId"],
          where: { productId: { in: productIds } },
          _count: { _all: true },
        }),
      ]),
    );
    return {
      mine: new Set(mine.map((f) => f.productId)),
      counts: new Map(counts.map((c) => [c.productId, c._count._all])),
    };
  } catch (error) {
    console.error("[favorites]", error instanceof Error ? error.message : error);
    return empty;
  }
}
