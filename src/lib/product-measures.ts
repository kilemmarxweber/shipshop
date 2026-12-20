/** Poids et dimensions d'un article. Tout est facultatif : null = non renseigné. */
export type ProductMeasures = {
  weightGrams?: number | null;
  lengthCm?: number | null;
  widthCm?: number | null;
  heightCm?: number | null;
};

export const MAX_WEIGHT_GRAMS = 10_000_000;
export const MAX_SIDE_CM = 2_000;

/** Saisie en kg : chiffres et une seule virgule (ou un point), au gramme près. */
export function sanitizeKg(raw: string) {
  const [whole = "", ...rest] = raw.replace(/\./g, ",").replace(/[^\d,]/g, "").split(",");
  return rest.length ? `${whole},${rest.join("").slice(0, 3)}` : whole;
}

export const sanitizeCm = (raw: string) => raw.replace(/\D/g, "").slice(0, 4);

/** Texte en kg → grammes. Vide : null. Illisible : NaN, refusé par `measuresError`. */
export function parseKg(text: string) {
  const value = text.trim();
  return value ? Math.round(Number.parseFloat(value.replace(",", ".")) * 1000) : null;
}

export const kgText = (grams: number) => String(grams / 1000).replace(".", ",");

/** Message à afficher, ou null si tout est bon (ou vide). */
export function measuresError(m: ProductMeasures) {
  const within = (value: number, max: number) => Number.isInteger(value) && value >= 1 && value <= max;
  if (m.weightGrams != null && !within(m.weightGrams, MAX_WEIGHT_GRAMS)) {
    return "Poids invalide : il doit être supérieur à 0 et ne pas dépasser 10 000 kg";
  }
  const sides = [m.lengthCm, m.widthCm, m.heightCm].filter((side) => side != null);
  if (sides.some((side) => !within(side, MAX_SIDE_CM))) {
    return "Dimensions invalides : chaque côté doit faire entre 1 et 2000 cm";
  }
  return sides.length === 1 || sides.length === 2
    ? "Dimensions incomplètes : il faut la longueur, la largeur et la hauteur"
    : null;
}

/** Champs à envoyer à l'API. Un champ jamais chargé reste absent, donc inchangé. */
export const pickMeasures = ({ weightGrams, lengthCm, widthCm, heightCm }: ProductMeasures) => ({
  weightGrams,
  lengthCm,
  widthCm,
  heightCm,
});

export const formatWeight = (grams: number) => (grams < 1000 ? `${grams} g` : `${kgText(grams)} kg`);

/** « 1,5 kg · 30 × 20 × 10 cm », ou null si rien n'est renseigné. */
export function formatMeasures(m: ProductMeasures) {
  return (
    [
      m.weightGrams ? formatWeight(m.weightGrams) : "",
      m.lengthCm && m.widthCm && m.heightCm ? `${m.lengthCm} × ${m.widthCm} × ${m.heightCm} cm` : "",
    ]
      .filter(Boolean)
      .join(" · ") || null
  );
}

export type WeightEstimate = {
  grams: number;
  /** Articles sans poids : le total est incomplet. */
  missing: number;
};

/** Simple indication : on ne facture jamais sur ce poids, seulement sur le colis pesé. */
export function estimateWeight(lines: { weightGrams?: number | null; quantity: number }[]): WeightEstimate {
  return {
    grams: lines.reduce((sum, line) => sum + (line.weightGrams ?? 0) * line.quantity, 0),
    missing: lines.filter((line) => !line.weightGrams).length,
  };
}

/** « 3 kg (1 article sans poids) », ou null si aucun poids n'est connu. */
export function formatEstimate(estimate: WeightEstimate | null | undefined) {
  if (!estimate?.grams) return null;
  const { grams, missing } = estimate;
  return `${formatWeight(grams)}${missing ? ` (${missing} article${missing > 1 ? "s" : ""} sans poids)` : ""}`;
}
