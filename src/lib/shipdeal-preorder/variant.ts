/**
 * Clé de rapprochement d'une variante (couleur + taille), identique pour la
 * précommande, le lot d'approvisionnement et les mouvements de stock.
 * "" = produit sans variante.
 */
function part(value: string | null | undefined) {
  return (value ?? "").trim().replace(/\s+/g, " ").toLocaleLowerCase("fr");
}

export function variantKey(
  color: string | null | undefined,
  size: string | null | undefined,
) {
  const c = part(color);
  const s = part(size);
  if (!c && !s) return "";
  return `${c}|${s}`;
}

/** Même produit + même variante : seule condition pour attribuer une unité. */
export function sameVariant(
  a: { optionColor?: string | null; optionSize?: string | null },
  b: { optionColor?: string | null; optionSize?: string | null },
) {
  return variantKey(a.optionColor, a.optionSize) ===
    variantKey(b.optionColor, b.optionSize);
}
