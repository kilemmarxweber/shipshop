import { variantKey } from "@/lib/shipdeal-preorder/variant";

type Variant = { optionColor?: string | null; optionSize?: string | null };

/** Libellé d'une variante choisie (« Noir · XL »), ou null. */
export function variantLabel(row: Variant) {
  return [row.optionColor, row.optionSize].filter(Boolean).join(" · ") || null;
}

/**
 * Variante envoyée avec un ajout au panier, à l'orthographe du catalogue.
 * Null quand rien n'est envoyé (ancienne application) : on n'impose rien.
 */
export function cartVariant(
  product: { colors: string[]; sizes: string[] },
  color?: string | null,
  size?: string | null,
) {
  if (!color?.trim() && !size?.trim()) return null;
  const pick = (list: string[], value: string | null | undefined, label: string) => {
    const wanted = variantKey(value, null);
    if (!wanted) return null;
    const match = list.find((entry) => variantKey(entry, null) === wanted);
    if (!match) throw new Error(`Cette ${label} n'existe pas pour ce produit`);
    return match;
  };
  return {
    optionColor: pick(product.colors, color, "couleur"),
    optionSize: pick(product.sizes, size, "taille"),
  };
}

export function cartVariantKey(variant: Variant | null) {
  return variantKey(variant?.optionColor, variant?.optionSize);
}
