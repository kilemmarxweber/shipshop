/**
 * Validation des positions GPS envoyées par le livreur.
 * Pure (sans base) pour être testée unitairement.
 */

export type GpsPoint = {
  lat: number;
  lng: number;
  accuracyM?: number | null;
  speedMps?: number | null;
  heading?: number | null;
  /** ms depuis epoch, horodatage de l'appareil */
  recordedAt: number;
  mocked?: boolean | null;
};

export type GpsVerdict =
  | { ok: true; usableForAlerts: boolean }
  | { ok: false; reason: GpsRejectReason };

export type GpsRejectReason =
  | "range"
  | "null_island"
  | "future"
  | "stale"
  | "mocked"
  | "speed";

export const GPS_LIMITS = {
  /** Au-delà, le point est gardé pour l'historique mais ne déclenche pas d'alerte */
  maxAccuracyForAlertsM: 150,
  /** ~200 km/h : au-delà c'est un saut GPS ou une falsification */
  maxSpeedMps: 55,
  /** Tolérance d'horloge de l'appareil */
  maxFutureMs: 2 * 60_000,
  /** Point trop ancien (renvoi tardif hors ligne) : historique seulement */
  maxAgeForAlertsMs: 10 * 60_000,
  /** Points plus vieux que ça : rejetés */
  maxAgeMs: 6 * 60 * 60_000,
};

const EARTH_M = 6_371_000;

export function metersBetweenPoints(
  a: { lat: number; lng: number },
  b: { lat: number; lng: number },
) {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_M * Math.asin(Math.min(1, Math.sqrt(s)));
}

export function validateGpsPoint(
  point: GpsPoint,
  previous: { lat: number; lng: number; recordedAt: number } | null,
  now = Date.now(),
): GpsVerdict {
  if (
    !Number.isFinite(point.lat) ||
    !Number.isFinite(point.lng) ||
    Math.abs(point.lat) > 90 ||
    Math.abs(point.lng) > 180
  ) {
    return { ok: false, reason: "range" };
  }
  if (Math.abs(point.lat) < 0.0001 && Math.abs(point.lng) < 0.0001) {
    return { ok: false, reason: "null_island" };
  }
  if (point.recordedAt - now > GPS_LIMITS.maxFutureMs) {
    return { ok: false, reason: "future" };
  }
  const age = now - point.recordedAt;
  if (age > GPS_LIMITS.maxAgeMs) return { ok: false, reason: "stale" };
  if (point.mocked) return { ok: false, reason: "mocked" };

  if (previous && point.recordedAt > previous.recordedAt) {
    const seconds = (point.recordedAt - previous.recordedAt) / 1000;
    const meters = metersBetweenPoints(previous, point);
    // Petits déplacements toujours acceptés (bruit GPS à l'arrêt).
    if (meters > 80 && seconds > 0 && meters / seconds > GPS_LIMITS.maxSpeedMps) {
      return { ok: false, reason: "speed" };
    }
  }

  const accurate =
    point.accuracyM == null || point.accuracyM <= GPS_LIMITS.maxAccuracyForAlertsM;
  const fresh = age <= GPS_LIMITS.maxAgeForAlertsMs;
  return { ok: true, usableForAlerts: accurate && fresh };
}
