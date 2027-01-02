import { OPEN_SHOP } from "@/lib/shop-open";
import { prisma, withDbRetry } from "@/lib/prisma";

export type LiveCatalogProduct = {
  id: string;
  title: string;
  description: string | null;
  images: string[];
  priceCents: number;
  currency: string;
  category: string;
  shop: { id: string; name: string; slug: string };
};

/**
 * Catalogue du live : uniquement les produits actifs de la boutique qui
 * diffuse (`shopId`). Pas de boutique → catalogue vide.
 */
export async function listLiveCatalogProducts(
  shopId: string | null | undefined,
  opts?: { q?: string; category?: string; first?: string[] },
): Promise<{ products: LiveCatalogProduct[]; categories: string[] }> {
  if (!shopId) return { products: [], categories: [] };
  const q = opts?.q?.trim() ?? "";
  const category = opts?.category?.trim() ?? "";
  const first = opts?.first ?? [];
  // `only` : les articles choisis ; `skip` : le reste du catalogue.
  const page = (ids: { only?: string[]; skip?: string[] }) => withDbRetry(() =>
    prisma.product.findMany({
      where: {
        ...(ids.only ? { id: { in: ids.only } } : ids.skip?.length ? { id: { notIn: ids.skip } } : {}),
        status: "ACTIVE",
        shopId,
        shop: OPEN_SHOP,
        ...(q
          ? {
              OR: [
                { title: { contains: q, mode: "insensitive" } },
                { description: { contains: q, mode: "insensitive" } },
                { category: { contains: q, mode: "insensitive" } },
              ],
            }
          : {}),
        ...(category ? { category } : {}),
      },
      orderBy: { updatedAt: "desc" },
      take: 40,
      select: {
        id: true,
        title: true,
        description: true,
        images: true,
        priceCents: true,
        currency: true,
        category: true,
        shop: { select: { id: true, name: true, slug: true } },
      },
    }),
  );
  // La sélection du direct d'abord, dans l'ordre du choix, même au-delà des 40.
  const picked = first.length ? await page({ only: first }) : [];
  picked.sort((a, b) => first.indexOf(a.id) - first.indexOf(b.id));
  const products = [...picked, ...(await page({ skip: first }))].slice(0, 40);
  const categories = await withDbRetry(() =>
    prisma.product.findMany({
      where: { status: "ACTIVE", shopId, shop: OPEN_SHOP },
      distinct: ["category"],
      select: { category: true },
      take: 40,
    }),
  );
  return {
    products,
    categories: categories.map((row) => row.category).filter(Boolean),
  };
}
