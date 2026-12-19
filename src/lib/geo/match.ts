/** Choix d'une ville à partir d'une position. Fonctions pures, sans base. */

export type GeoPoint = { lat: number; lng: number };
export type CityPoint = GeoPoint & { id: string; countryIso: string; delivers?: boolean };

/** Au-delà, une position ne désigne plus la ville. */
export const CITY_RADIUS_KM = 60;
/** Au-delà, une position GPS contredit la ville choisie (grandes communes rurales incluses). */
export const CITY_MAX_REACH_KM = 150;

export function kmBetween(a: GeoPoint, b: GeoPoint) {
  const rad = Math.PI / 180;
  const h =
    Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lng - a.lng) * rad) / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * Ville la plus proche, ou null si aucune n'est assez près.
 *
 * Kinshasa et Brazzaville sont à une dizaine de km : près d'une frontière, la
 * distance seule ne suffit pas. Sans pays connu, on ne tranche que si une seule
 * des villes possibles est desservie ; sinon null, et on demande la ville.
 */
export function nearestCity<T extends CityPoint>(
  cities: T[],
  at: GeoPoint,
  countryIso?: string | null,
): T | null {
  const near = cities
    .map((city) => ({ city, km: kmBetween(at, city) }))
    .filter((x) => x.km <= CITY_RADIUS_KM)
    .sort((a, b) => a.km - b.km);
  const inCountry = countryIso ? near.filter((x) => x.city.countryIso === countryIso) : [];
  const pool = inCountry.length > 0 ? inCountry : near;
  const best = pool[0];
  if (!best) return null;
  if (pool.every((x) => x.city.countryIso === best.city.countryIso)) return best.city;
  const served = pool.filter((x) => x.city.delivers);
  const countries = new Set(served.map((x) => x.city.countryIso));
  return countries.size === 1 ? served[0]!.city : null;
}

