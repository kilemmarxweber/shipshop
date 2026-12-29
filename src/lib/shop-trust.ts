/**
 * Niveau de confiance d'une boutique (port de `shopTrust`, Kwetu Shop mobile).
 * - Non vérifiée (KYC vendeur non approuvé) : pas d'étoiles.
 * - Vérifiée : 3 étoiles.
 * - Vérifiée + beaucoup de ventes + beaucoup de réductions : 5 étoiles.
 */

/** Palette « boutique vérifiée » : vert confiance, blanc, jaune. */
export const VERIFIED_COLORS = {
  green: "#137A3D",
  greenDark: "#0D5F2F",
  gold: "#F5B800",
} as const;

/** Palette « boutique non vérifiée » : gris neutre + orange d'alerte. */
export const UNVERIFIED_COLORS = {
  slate: "#3A3F47",
  slateDark: "#2B2F35",
  orange: "#FF8A00",
} as const;

export const TOP_SHOP_MIN_SALES = 20;
export const TOP_SHOP_MIN_PROMO_SHARE = 0.3;

export type ShopTrust = {
  verified: boolean;
  stars: 0 | 3 | 5;
  sales: number;
  promoCount: number;
};

type TrustProduct = {
  priceCents: number;
  compareAtCents?: number | null;
  promoPercent?: number | null;
  soldCount?: number | null;
};

function hasPromo(p: TrustProduct) {
  if (p.promoPercent && p.promoPercent > 0) return true;
  return Boolean(p.compareAtCents && p.compareAtCents > p.priceCents);
}

export function shopTrust(verified: boolean, products: TrustProduct[]): ShopTrust {
  const sales = products.reduce((sum, p) => sum + (p.soldCount ?? 0), 0);
  const promoCount = products.filter(hasPromo).length;
  const promoShare = products.length ? promoCount / products.length : 0;
  const top = sales >= TOP_SHOP_MIN_SALES && promoShare >= TOP_SHOP_MIN_PROMO_SHARE;
  return { verified, stars: !verified ? 0 : top ? 5 : 3, sales, promoCount };
}
