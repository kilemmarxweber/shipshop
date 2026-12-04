/**
 * Seuils de proximité livreur → client, configurables côté serveur.
 *
 * DELIVERY_PROXIMITY_METERS       : seuils décroissants, ex. "5000,2000,1000,300,100"
 * DELIVERY_PROXIMITY_PUSH_METERS  : seuils qui envoient un push (les autres vont
 *                                   seulement dans la cloche), ex. "1000,100"
 * DELIVERY_NEAR_STAGE_METERS      : seuil qui fait passer l'étape à NEAR_DESTINATION
 * DELIVERY_ARRIVE_MAX_METERS      : distance max pour que le livreur confirme « arrivé »
 */

export type ProximityConfig = {
  thresholds: number[];
  pushThresholds: Set<number>;
  nearStageMeters: number;
  arriveMaxMeters: number;
};

function parseList(raw: string | undefined, fallback: number[]) {
  const values = (raw ?? "")
    .split(",")
    .map((v) => Number(v.trim()))
    .filter((v) => Number.isFinite(v) && v > 0);
  const list = values.length ? values : fallback;
  return [...new Set(list)].sort((a, b) => b - a);
}

export function proximityConfig(
  env: Record<string, string | undefined> = process.env,
): ProximityConfig {
  const thresholds = parseList(
    env.DELIVERY_PROXIMITY_METERS,
    [5000, 2000, 1000, 300, 100],
  );
  const push = parseList(env.DELIVERY_PROXIMITY_PUSH_METERS, [1000, 100]);
  const near = Number(env.DELIVERY_NEAR_STAGE_METERS);
  const arrive = Number(env.DELIVERY_ARRIVE_MAX_METERS);
  return {
    thresholds,
    pushThresholds: new Set(push.filter((m) => thresholds.includes(m))),
    nearStageMeters: Number.isFinite(near) && near > 0 ? near : 1000,
    arriveMaxMeters: Number.isFinite(arrive) && arrive > 0 ? arrive : 300,
  };
}

/**
 * Tolérance GPS (hystérésis) : il faut être franchement sous le seuil.
 * Sous 300 m on exige 15 % de marge ou la précision annoncée, plafonnée.
 */
export function hysteresisMeters(threshold: number, accuracyM?: number | null) {
  const ratio = threshold * 0.1;
  const acc = accuracyM != null && Number.isFinite(accuracyM) ? accuracyM : 25;
  return Math.min(Math.max(ratio, acc * 0.5, 10), threshold * 0.3);
}

/**
 * Niveau atteint pour une distance : rang 1 = premier (plus grand) seuil.
 * Renvoie 0 si aucun seuil franchi (avec hystérésis).
 */
export function levelForDistance(
  distanceM: number,
  config: ProximityConfig,
  accuracyM?: number | null,
) {
  let level = 0;
  config.thresholds.forEach((threshold, index) => {
    if (distanceM <= threshold - hysteresisMeters(threshold, accuracyM)) {
      level = index + 1;
    }
  });
  return level;
}

export function thresholdForLevel(level: number, config: ProximityConfig) {
  return level > 0 ? (config.thresholds[level - 1] ?? null) : null;
}

/**
 * Décision pour une nouvelle position : un seul envoi par seuil et par
 * livraison, jamais de retour en arrière (le niveau ne descend pas si le
 * livreur s'éloigne puis revient). Si plusieurs seuils sont franchis d'un
 * coup, seul le plus proche est notifié.
 */
export function proximityDecision(input: {
  distanceM: number;
  accuracyM?: number | null;
  previousLevel: number;
  config: ProximityConfig;
}) {
  const level = levelForDistance(input.distanceM, input.config, input.accuracyM);
  if (level <= input.previousLevel) {
    return { level: input.previousLevel, crossed: null as number | null };
  }
  const threshold = thresholdForLevel(level, input.config);
  return { level, crossed: threshold };
}
