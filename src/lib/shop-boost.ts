import { fromUsdCents, type FxRates } from "@/lib/money";

/** Prix catalogue ShipBoost (USD cents), convertis dans la devise de la boutique. */
export const BOOST_PACKS = [
  { days: 1, usdCents: 300 },
  { days: 3, usdCents: 900 },
  { days: 7, usdCents: 2500 },
  { days: 30, usdCents: 9000 },
  { days: 180, usdCents: 45000 },
  { days: 365, usdCents: 80000 },
] as const;

export type BoostDays = (typeof BOOST_PACKS)[number]["days"];

/** Pack mis en avant dans l'UI. */
export const BOOST_POPULAR_DAYS: BoostDays = 7;

/** Un produit sponsorisé toutes les N cartes du fil « Pour toi ». */
export const BOOST_FEED_EVERY = 6;

export function boostPack(days: number) {
  return BOOST_PACKS.find((p) => p.days === days) ?? null;
}

export function boostPackLabel(days: number) {
  if (days === 1) return "1 jour";
  if (days === 30) return "1 mois";
  if (days === 180) return "6 mois";
  if (days === 365) return "1 an";
  return `${days} jours`;
}

/** Prix d'un pack (une zone) dans la devise de la boutique. */
export function boostPackPriceCents(
  usdCents: number,
  currency: string | null | undefined,
  fx?: FxRates,
) {
  return fromUsdCents(usdCents, currency, fx);
}

export type BoostZoneTarget = {
  targetCity: string | null;
  targetCommune: string | null;
  targetQuartier: string | null;
  targetAvenue: string | null;
  /** ShipBoost v2 (optionnels : anciens appels inchangés) */
  targetCountry?: string | null;
  targetProvince?: string | null;
  targetLat?: number | null;
  targetLng?: number | null;
  targetRadiusKm?: number | null;
  geoStrict?: boolean;
};

function norm(value?: string | null) {
  return (
    value
      ?.trim()
      .toLowerCase()
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "") ?? ""
  );
}

/** Clé stable d'une zone (même zone = prolongation, pas un 2e boost). */
export function boostZoneKey(zone: Partial<BoostZoneTarget>) {
  const base = [
    norm(zone.targetCity),
    norm(zone.targetCommune),
    norm(zone.targetQuartier),
    norm(zone.targetAvenue),
  ].join("|");
  // Champs v2 ajoutés seulement s'ils sont renseignés : les clés des zones
  // existantes ne changent pas (prolongation toujours reconnue). Le pays n'y
  // entre pas : la ville, obligatoire, le détermine déjà.
  const extra = [
    norm(zone.targetProvince),
    zone.targetRadiusKm && zone.targetLat != null && zone.targetLng != null
      ? `${zone.targetLat.toFixed(3)},${zone.targetLng.toFixed(3)},${zone.targetRadiusKm}`
      : "",
    zone.geoStrict ? "strict" : "",
  ];
  return extra.some(Boolean) ? `${base}|${extra.join("|")}` : base;
}

export function boostZoneLabel(zone: Partial<BoostZoneTarget>) {
  const parts = [
    zone.targetProvince &&
    norm(zone.targetProvince) !== norm(zone.targetCity)
      ? zone.targetProvince
      : null,
    zone.targetCity,
    zone.targetCommune,
    zone.targetQuartier,
    zone.targetAvenue,
  ]
    .map((v) => v?.trim())
    .filter(Boolean);
  const label = parts.length ? parts.join(" · ") : "Toutes zones";
  return zone.targetRadiusKm ? `${label} · ${zone.targetRadiusKm} km` : label;
}
