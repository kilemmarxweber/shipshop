/**
 * Type attribué par l'équipe Kwetu Shop à des Business existants : ceux créés
 * avant les types n'en ont pas, aucun interrupteur ne les atteint.
 *
 * Hors de portée : la vitrine d'occasion d'un particulier et tout Business à
 * dossier (pharmacie vérifiée, en attente ou refusée).
 */
import { z } from "zod";
import type { Prisma } from "@/generated/prisma/client";
import { BusinessInputError } from "@/lib/business/business.server";
import { prisma, withDbRetry } from "@/lib/prisma";
import { shopSearch } from "@/lib/shop-list-page";

/** « Sans type » dans les filtres. */
export const NO_TYPE = "none";
const PAGE = 30;

const CHANGEABLE = { isOccasionStall: false, verification: "NOT_REQUIRED" } satisfies Prisma.ShopWhereInput;

/** `q` : nom, adresse de page, propriétaire ou catégorie d'un article en vente. */
function filter(from: string, q: string): Prisma.ShopWhereInput {
  const search: Prisma.ShopWhereInput[] = q
    ? [
        {
          OR: [
            shopSearch(q),
            { products: { some: { status: "ACTIVE", category: { contains: q, mode: "insensitive" } } } },
          ],
        },
      ]
    : [];
  return { AND: [CHANGEABLE, { businessTypeId: from === NO_TYPE ? null : from }, ...search] };
}

export async function listShopsOfType(input: { from: string; q: string; cursor: string | null }) {
  const where = filter(input.from, input.q.trim().slice(0, 80));
  const [rows, total] = await Promise.all([
    withDbRetry(() =>
      prisma.shop.findMany({
        where,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: PAGE + 1,
        ...(input.cursor ? { cursor: { id: input.cursor }, skip: 1 } : {}),
        select: {
          id: true,
          name: true,
          slug: true,
          owner: { select: { name: true } },
          city: { select: { name: true } },
        },
      }),
    ),
    withDbRetry(() => prisma.shop.count({ where })),
  ]);
  const page = rows.slice(0, PAGE);
  // Ce que chaque Business vend, pour choisir son type sans l'ouvrir.
  const sold = await withDbRetry(() =>
    prisma.product.groupBy({
      by: ["shopId", "category"],
      where: { shopId: { in: page.map((shop) => shop.id) }, status: "ACTIVE" },
      _count: { _all: true },
    }),
  );
  return {
    shops: page.map((shop) => {
      const mine = sold.filter((row) => row.shopId === shop.id).sort((a, b) => b._count._all - a._count._all);
      return {
        id: shop.id,
        name: shop.name,
        slug: shop.slug,
        ownerName: shop.owner?.name ?? null,
        city: shop.city?.name ?? null,
        productCount: mine.reduce((sum, row) => sum + row._count._all, 0),
        categories: mine.slice(0, 3).map((row) => row.category),
      };
    }),
    total,
    nextCursor: rows.length > PAGE ? page[page.length - 1]!.id : null,
  };
}

export const assignSchema = z
  .object({
    /** Type voulu ; null retire le type. */
    typeId: z.string().min(1).max(60).nullable(),
    /** Type actuel des Business visés (« none » : sans type). */
    from: z.string().min(1).max(60),
    /** Les Business cochés… */
    shopIds: z.array(z.string().min(1)).min(1).max(200).optional(),
    /** … ou tous ceux de la recherche, avec le nombre vu à l'écran. */
    q: z.string().max(80).optional(),
    expected: z.number().int().min(1).optional(),
  })
  .refine((value) => value.shopIds !== undefined || value.expected !== undefined, "Choisis au moins un Business");

export async function assignBusinessType(input: z.infer<typeof assignSchema>) {
  if (input.typeId) {
    const type = await withDbRetry(() =>
      prisma.businessType.findUnique({ where: { id: input.typeId! }, select: { label: true, requiresVerification: true } }),
    );
    if (!type) throw new BusinessInputError("Type introuvable", "NOT_FOUND", 404);
    if (type.requiresVerification) {
      throw new BusinessInputError(
        `« ${type.label} » demande un dossier vérifié : le vendeur crée un nouveau Business.`,
        "BUSINESS_VERIFY_NEW",
        409,
      );
    }
  }
  const where: Prisma.ShopWhereInput = input.shopIds
    ? { AND: [filter(input.from, ""), { id: { in: input.shopIds } }] }
    : filter(input.from, (input.q ?? "").trim());

  return prisma.$transaction(async (tx) => {
    // Les identifiants vont dans la trace : de quoi revenir sur une erreur.
    const ids = (await tx.shop.findMany({ where, select: { id: true } })).map((shop) => shop.id);
    const { count } = await tx.shop.updateMany({
      where: { AND: [where, { id: { in: ids } }] },
      data: { businessTypeId: input.typeId },
    });
    // « Tous » : seulement si la liste est encore celle que la personne a confirmée.
    if (!input.shopIds && count !== input.expected) {
      throw new BusinessInputError(
        `La liste a changé (${count} Business) : relisez-la avant de confirmer.`,
        "ASSIGN_CHANGED",
        409,
      );
    }
    return { updated: count, ids };
  });
}
