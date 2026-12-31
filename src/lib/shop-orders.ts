import type { Prisma } from "@/generated/prisma/client";
import { prisma, withDbRetry } from "@/lib/prisma";
import { managedShopsWhere } from "@/lib/shop-access";

/** Boutiques choisies en même temps dans « Commandes boutique ». */
const MAX_SHOPS = 100;
/** Dernières commandes renvoyées, toutes boutiques choisies confondues. */
export const MULTI_SHOP_ORDERS = 150;

export type ShopOrdersScope =
  | { ok: true; where: Prisma.OrderWhereInput; isPlatform: boolean }
  | { ok: false; status: 400 | 403; error: string };

/** `shopId=all` ou `shopId=id1,id2` : plusieurs boutiques à la fois. */
export function isMultiShop(shopId: string) {
  return shopId === "all" || shopId.includes(",");
}

/**
 * Commandes de plusieurs boutiques : toutes celles que l'utilisateur gère
 * (`all` ; toute la plateforme pour l'owner ou l'admin Kwetu Shop), ou une
 * liste. Une seule boutique non gérée dans la liste et tout est refusé.
 */
export async function shopOrdersScope(
  userId: string,
  shopId: string,
): Promise<ShopOrdersScope> {
  const { where, isPlatform } = await managedShopsWhere(userId, "orders.read");
  if (shopId === "all") {
    return { ok: true, where: isPlatform ? {} : { shop: where }, isPlatform };
  }
  const ids = [...new Set(shopId.split(",").map((id) => id.trim()).filter(Boolean))];
  if (ids.length === 0 || ids.length > MAX_SHOPS) {
    return { ok: false, status: 400, error: "Choix de boutiques invalide" };
  }
  const managed = await withDbRetry(() =>
    prisma.shop.count({ where: { AND: [where, { id: { in: ids } }] } }),
  );
  if (managed !== ids.length) {
    return { ok: false, status: 403, error: "Accès refusé" };
  }
  return { ok: true, where: { shopId: { in: ids } }, isPlatform };
}

/** Total et commandes à traiter par boutique, même au-delà de la liste. */
export async function shopOrderCounts(
  where: Prisma.OrderWhereInput,
  openStatuses: readonly string[],
) {
  const rows = await withDbRetry(() =>
    prisma.order.groupBy({
      by: ["shopId", "status"],
      where,
      _count: { _all: true },
    }),
  );
  const counts = new Map<string, { shopId: string; total: number; open: number }>();
  for (const row of rows) {
    const entry = counts.get(row.shopId) ?? { shopId: row.shopId, total: 0, open: 0 };
    entry.total += row._count._all;
    if (openStatuses.includes(row.status)) entry.open += row._count._all;
    counts.set(row.shopId, entry);
  }
  return [...counts.values()];
}
