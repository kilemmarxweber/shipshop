/**
 * Ciblage géographique ShipBoost (fonctions pures, testées sans base).
 *
 * Hiérarchie : pays › province › ville › commune › quartier (› avenue), plus
 * un rayon autour d'un point choisi par le vendeur.
 *
 *  - exact    : tous les niveaux ciblés correspondent (ou dans le rayon) → poids 1
 *  - global   : campagne sans ciblage                                     → poids 0.7
 *  - partial  : niveaux connus identiques, niveau fin inconnu chez le
 *               visiteur (position sans commune, profil seul…)            → poids 0.35
 *  - widened  : même ville mais autre commune / quartier, accepté
 *               SEULEMENT si la campagne est très en retard et non stricte → poids 0.25
 *
 * Jamais d'élargissement entre villes, provinces ou pays différents.
 * Une campagne « zone stricte » n'accepte que exact.
 */

export type BoostGeoTarget = {
  targetCountry?: string | null;
  targetProvince?: string | null;
  targetCity?: string | null;
  targetCommune?: string | null;
  targetQuartier?: string | null;
  targetAvenue?: string | null;
  targetLat?: number | null;
  targetLng?: number | null;
  targetRadiusKm?: number | null;
  geoStrict?: boolean | null;
};

export type ViewerZone = {
  country?: string | null;
  province?: string | null;
  city?: string | null;
  commune?: string | null;
  quartier?: string | null;
  avenue?: string | null;
  lat?: number | null;
  lng?: number | null;
};

export type GeoMatch =
  | { ok: true; level: "exact" | "global" | "partial" | "widened"; score: number }
  | { ok: false; level: "out" };

export const GEO_SCORE = {
  exact: 1,
  global: 0.7,
  partial: 0.35,
  widened: 0.25,
} as const;

export function normPlace(value?: string | null) {
  const v = value
    ?.trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
  return v ? v : null;
}

const COUNTRY_ALIASES: Record<string, string> = {
  cd: "cd",
  rdc: "cd",
  drc: "cd",
  "rd congo": "cd",
  "congo kinshasa": "cd",
  "republique democratique du congo": "cd",
  "democratic republic of the congo": "cd",
  cg: "cg",
  "congo brazzaville": "cg",
  "republique du congo": "cg",
  ao: "ao",
  angola: "ao",
};

export function normCountry(value?: string | null) {
  const v = normPlace(value);
  if (!v) return null;
  return COUNTRY_ALIASES[v] ?? (v.length === 2 ? v : v);
}

/** Distance en km (formule de haversine). */
export function distanceKm(aLat: number, aLng: number, bLat: number, bLng: number) {
  const rad = Math.PI / 180;
  const dLat = (bLat - aLat) * rad;
  const dLng = (bLng - aLng) * rad;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(aLat * rad) * Math.cos(bLat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h)));
}

const LEVELS = ["country", "province", "city", "commune", "quartier", "avenue"] as const;
type Level = (typeof LEVELS)[number];
/** Niveaux qu'un élargissement de secours peut ignorer (sous la ville). */
const WIDENABLE: ReadonlySet<Level> = new Set(["commune", "quartier", "avenue"]);

function targetLevels(t: BoostGeoTarget): Record<Level, string | null> {
  return {
    country: normCountry(t.targetCountry),
    province: normPlace(t.targetProvince),
    city: normPlace(t.targetCity),
    commune: normPlace(t.targetCommune),
    quartier: normPlace(t.targetQuartier),
    avenue: normPlace(t.targetAvenue),
  };
}

function viewerLevels(v: ViewerZone): Record<Level, string | null> {
  return {
    country: normCountry(v.country),
    province: normPlace(v.province),
    city: normPlace(v.city),
    commune: normPlace(v.commune),
    quartier: normPlace(v.quartier),
    avenue: normPlace(v.avenue),
  };
}

export function hasRadius(t: BoostGeoTarget) {
  return (
    typeof t.targetLat === "number" &&
    typeof t.targetLng === "number" &&
    typeof t.targetRadiusKm === "number" &&
    t.targetRadiusKm > 0
  );
}

/**
 * @param allowFallback décidé par le moteur : config.geoFallback, campagne non
 * stricte ET en retard sur son rythme (voir engine.ts).
 * @param allowPartial  visiteur sans niveau fin connu (pas de position) : accepté
 * avec un poids réduit, sauf zone stricte.
 */
export function matchBoostZone(
  target: BoostGeoTarget,
  viewer: ViewerZone,
  opts: { allowPartial: boolean; allowFallback: boolean },
): GeoMatch {
  const strict = Boolean(target.geoStrict);
  const t = targetLevels(target);
  const v = viewerLevels(viewer);
  const radius = hasRadius(target);
  const hasAdmin = LEVELS.some((l) => t[l]);

  if (!radius && !hasAdmin) return { ok: true, level: "global", score: GEO_SCORE.global };

  if (radius) {
    if (typeof viewer.lat === "number" && typeof viewer.lng === "number") {
      const d = distanceKm(target.targetLat!, target.targetLng!, viewer.lat, viewer.lng);
      if (d <= target.targetRadiusKm!) return { ok: true, level: "exact", score: GEO_SCORE.exact };
      // Hors rayon : le niveau administratif éventuel sert de secours (même ville).
      if (!hasAdmin || strict || !opts.allowFallback) return { ok: false, level: "out" };
    } else if (!hasAdmin) {
      return { ok: false, level: "out" };
    }
  }

  let unknownFine = false;
  let differsFine = false;
  for (const level of LEVELS) {
    const want = t[level];
    if (!want) continue;
    const have = v[level];
    if (have === want) continue;
    // Kinshasa est à la fois ville et province : on accepte l'une pour l'autre.
    if (level === "province" && v.city && v.city === want) continue;
    if (!have) {
      if (!WIDENABLE.has(level)) {
        // Pays / province / ville inconnus : impossible d'affirmer la zone.
        if (level === "country" && (v.city || v.province)) continue;
        return { ok: false, level: "out" };
      }
      unknownFine = true;
      continue;
    }
    if (!WIDENABLE.has(level)) return { ok: false, level: "out" };
    differsFine = true;
  }

  if (radius) {
    // On arrive ici seulement si le visiteur est hors rayon (ou sans position)
    // et que la ville correspond : élargissement de secours uniquement.
    if (strict || !opts.allowFallback) return { ok: false, level: "out" };
    return { ok: true, level: "widened", score: GEO_SCORE.widened };
  }
  if (!unknownFine && !differsFine) return { ok: true, level: "exact", score: GEO_SCORE.exact };
  if (strict) return { ok: false, level: "out" };
  if (differsFine) {
    return opts.allowFallback
      ? { ok: true, level: "widened", score: GEO_SCORE.widened }
      : { ok: false, level: "out" };
  }
  return opts.allowPartial
    ? { ok: true, level: "partial", score: GEO_SCORE.partial }
    : { ok: false, level: "out" };
}

/** Libellé lisible de la zone ciblée (jamais de coordonnées affichées). */
export function boostTargetLabel(t: BoostGeoTarget) {
  const parts = [
    t.targetCountry,
    t.targetProvince,
    t.targetCity,
    t.targetCommune,
    t.targetQuartier,
    t.targetAvenue,
  ]
    .map((v) => v?.trim())
    .filter((v): v is string => Boolean(v));
  // Province = ville (Kinshasa) : pas de doublon dans le libellé.
  const unique = parts.filter(
    (p, i) => parts.findIndex((q) => normPlace(q) === normPlace(p)) === i,
  );
  const base = unique.length ? unique.join(" · ") : "Toutes zones";
  return hasRadius(t) ? `${base} · rayon ${t.targetRadiusKm} km` : base;
}
