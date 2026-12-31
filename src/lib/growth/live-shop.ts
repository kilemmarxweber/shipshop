import { prisma, withDbRetry } from "@/lib/prisma";
import { isShopOpen, OPEN_SHOP, TYPE_ACTIVE } from "@/lib/shop-open";
import { isAcceptedPromoter } from "@/lib/creator/creator.server";

/** Boutique qui diffuse le live : nom, logo et catalogue montrés aux viewers. */
export type LiveShop = {
  id: string;
  name: string;
  slug: string;
  logoUrl: string | null;
};

const shopSelect = {
  id: true,
  name: true,
  slug: true,
  logoUrl: true,
} as const;

/**
 * Boutiques actives dont l'utilisateur est propriétaire. Le live est ouvert à
 * tous les vendeurs : aucune condition d'abonnés, de badge ou d'influenceur.
 */
export async function listSellerLiveShops(userId: string): Promise<LiveShop[]> {
  return withDbRetry(() =>
    prisma.shop.findMany({
      where: { ownerUserId: userId, ...OPEN_SHOP },
      orderBy: { createdAt: "asc" },
      select: shopSelect,
    }),
  );
}

export async function canHostLive(userId: string) {
  const count = await withDbRetry(() =>
    prisma.shop.count({ where: { ownerUserId: userId, ...OPEN_SHOP } }),
  );
  return count > 0;
}

/** Produit actif de cette boutique (seuls eux peuvent passer dans le live). */
export async function isLiveShopProduct(shopId: string, productId: string) {
  const row = await withDbRetry(() =>
    prisma.product.findFirst({
      where: { id: productId, shopId, shop: OPEN_SHOP, status: "ACTIVE" },
      select: { id: true },
    }),
  );
  return Boolean(row);
}

/**
 * Boutique du live : celle du produit du live (toujours une boutique du
 * vendeur), sinon sa première boutique active.
 */
export async function resolveLiveShop(live: {
  userId: string;
  productId?: string | null;
}): Promise<LiveShop | null> {
  if (live.productId) {
    const product = await withDbRetry(() =>
      prisma.product.findUnique({
        where: { id: live.productId! },
        select: {
          shop: { select: { ...shopSelect, ownerUserId: true, isActive: true, businessType: TYPE_ACTIVE } },
        },
      }),
    );
    const shop = product?.shop;
    // Son Business, ou celui qui l'accepte comme promoteur (ShopCreator).
    if (
      shop &&
      isShopOpen(shop) &&
      (shop.ownerUserId === live.userId || (await isAcceptedPromoter(prisma, shop.id, live.userId)))
    ) {
      return {
        id: shop.id,
        name: shop.name,
        slug: shop.slug,
        logoUrl: shop.logoUrl,
      };
    }
  }
  const [first] = await listSellerLiveShops(live.userId);
  return first ?? null;
}

/** Dernier produit actif de la boutique : fixe la boutique d'un nouveau live. */
export async function latestShopProductId(shopId: string) {
  const row = await withDbRetry(() =>
    prisma.product.findFirst({
      where: { shopId, shop: OPEN_SHOP, status: "ACTIVE" },
      orderBy: { updatedAt: "desc" },
      select: { id: true },
    }),
  );
  return row?.id ?? null;
}
