/**
 * Type de mes Business, gardé par le navigateur : « Chargement de ma
 * pharmacie… » s'affiche avant que le serveur ait répondu.
 */
import type { ShopKind } from "@/lib/business/shop-words";

type KnownShop = { id?: string; slug?: string | null; businessType?: ShopKind | null };

export type MyShopsAnswer = {
  shops?: KnownShop[];
  pendingShops?: KnownShop[];
  /** Boutiques du compte lui-même (l'équipe Kwetu Shop les reçoit toutes). */
  ownShopIds?: string[];
  isPlatformOwner?: boolean;
};

type MyShop = { slug: string | null; kind: ShopKind | null };

const mineKey = (userId: string) => `shop.mine:${userId}`;

export function rememberMyShops(userId: string | null | undefined, data: unknown) {
  const answer = data as MyShopsAnswer | null | undefined;
  if (!userId || !answer?.shops) return;
  const own = new Set(answer.ownShopIds ?? []);
  let list = answer.shops.filter((shop) => shop.id && own.has(shop.id));
  // Équipe d'une boutique : elle n'en est pas propriétaire mais c'est la sienne.
  if (!list.length && !answer.isPlatformOwner) list = answer.shops;
  if (!list.length) list = answer.pendingShops ?? [];
  const mine = list.map(
    (shop): MyShop => ({
      slug: shop.slug ?? null,
      kind: shop.businessType ? { id: shop.businessType.id, label: shop.businessType.label } : null,
    }),
  );
  try {
    window.localStorage.setItem(mineKey(userId), JSON.stringify(mine));
  } catch {
    /* stockage plein ou refusé : le mot « boutique » servira */
  }
}

function myShops(userId: string | null | undefined): MyShop[] {
  if (!userId || typeof window === "undefined") return [];
  try {
    return JSON.parse(window.localStorage.getItem(mineKey(userId)) ?? "[]") as MyShop[];
  } catch {
    return [];
  }
}

export function myShopKinds(userId: string | null | undefined) {
  return myShops(userId).map((shop) => shop.kind);
}

export function myShopBySlug(userId: string | null | undefined, slug: string) {
  return myShops(userId).find((shop) => shop.slug === slug) ?? null;
}
