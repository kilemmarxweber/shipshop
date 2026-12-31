/**
 * Choix d'une variante sur la fiche (site) : sans dépendance serveur.
 */
import { variantKey } from "@/lib/shipdeal-preorder/variant";

export type VariantView = {
  optionColor: string | null;
  optionSize: string | null;
  variantKey: string;
  /** Prix payé, réduction comprise. */
  priceCents: number;
  compareAtCents: number | null;
  quantity: number;
  /** Vendeur seulement. */
  listPriceCents?: number;
  sku?: string | null;
};

export function findVariant(
  variants: VariantView[] | null | undefined,
  color: string | null,
  size: string | null,
) {
  if (!variants?.length) return null;
  const key = variantKey(color, size);
  return variants.find((row) => row.variantKey === key) ?? null;
}

const same = (a: string | null, b: string | null) => variantKey(a, null) === variantKey(b, null);

/** Une variante en stock correspond à ce choix (null = n'importe lequel). */
export function optionInStock(
  variants: VariantView[] | null | undefined,
  color: string | null,
  size: string | null,
) {
  if (!variants?.length) return true;
  return variants.some(
    (row) =>
      row.quantity > 0 &&
      (color == null || same(row.optionColor, color)) &&
      (size == null || same(row.optionSize, size)),
  );
}

/** Premier choix proposé à l'ouverture : la première variante en stock. */
export function firstVariant(variants: VariantView[] | null | undefined) {
  if (!variants?.length) return null;
  return variants.find((row) => row.quantity > 0) ?? variants[0];
}
