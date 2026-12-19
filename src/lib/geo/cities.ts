import { CITY_MAX_REACH_KM, kmBetween, nearestCity } from "@/lib/geo/match";
import { geoSlug } from "@/lib/kinshasa-geo";
import { prisma, withDbRetry } from "@/lib/prisma";

export const CITY_SELECT = {
  id: true,
  name: true,
  countryIso: true,
  provinceId: true,
  lat: true,
  lng: true,
  country: { select: { name: true, currency: true, timezone: true } },
  province: { select: { name: true, timezone: true } },
} as const;

const ACTIVE = { isActive: true, country: { isActive: true } } as const;

export type CityRow = Awaited<ReturnType<typeof listActiveCities>>[number];

/** Villes proposées, avec `delivers` = au moins une zone de livraison active. */
export async function listActiveCities(countryIso?: string | null) {
  const rows = await withDbRetry(() =>
    prisma.city.findMany({
      where: { ...ACTIVE, ...(countryIso ? { countryIso } : {}) },
      orderBy: { name: "asc" },
      select: {
        ...CITY_SELECT,
        zones: { where: { isActive: true }, select: { id: true }, take: 1 },
      },
    }),
  );
  return rows.map(({ zones, ...city }) => ({ ...city, delivers: zones.length > 0 }));
}

/**
 * Ville désignée par un identifiant, sinon un nom, sinon une position.
 * Un nom inconnu ne retombe pas sur la position : « Kasangulu » n'est pas
 * Kinshasa, même à 30 km.
 */
export async function resolveCity(input: {
  cityId?: string | null;
  name?: string | null;
  lat?: number | null;
  lng?: number | null;
  /** Départage deux villes du même nom ou de part et d'autre d'une frontière. */
  countryIso?: string | null;
}): Promise<CityRow | null> {
  const cities = await listActiveCities();
  if (input.cityId) return cities.find((c) => c.id === input.cityId) ?? null;
  const name = input.name?.trim();
  if (name) {
    const slug = geoSlug(name);
    const hits = cities.filter((c) => geoSlug(c.name) === slug);
    return hits.find((c) => c.countryIso === input.countryIso) ?? (hits.length === 1 ? hits[0]! : null);
  }
  if (input.lat == null || input.lng == null) return null;
  return nearestCity(cities, { lat: input.lat, lng: input.lng }, input.countryIso);
}

/**
 * Localisation d'une boutique à enregistrer. La ville choisie prime ; sans
 * elle, on la déduit de la position. Position et ville restent cohérentes :
 * changer de ville sans donner de GPS replace la boutique au centre-ville,
 * sinon la distance facturée serait celle de l'ancienne ville.
 */
export async function shopLocationData(
  body: {
    cityId?: string | null;
    commune?: string | null;
    quartier?: string | null;
    address?: string | null;
    lat?: number;
    lng?: number;
  },
  opts: { countryIso?: string | null; current?: { cityId: string | null; lat: number; lng: number } } = {},
) {
  const gps = typeof body.lat === "number" && typeof body.lng === "number" ? { lat: body.lat, lng: body.lng } : null;
  const text = {
    ...(body.commune !== undefined ? { commune: body.commune?.trim() || null } : {}),
    ...(body.quartier !== undefined ? { quartier: body.quartier?.trim() || null } : {}),
    ...(body.address !== undefined ? { address: body.address?.trim() || null } : {}),
  };
  if (body.cityId) {
    const city = await resolveCity({ cityId: body.cityId });
    if (!city) throw new Error("Ville inconnue ou désactivée");
    if (gps && kmBetween(gps, city) > CITY_MAX_REACH_KM) {
      throw new Error(`La position GPS ne correspond pas à ${city.name}`);
    }
    const at = gps ?? opts.current ?? null;
    const keep = at && kmBetween(at, city) <= CITY_MAX_REACH_KM ? at : city;
    return { ...text, cityId: city.id, lat: keep.lat, lng: keep.lng };
  }
  if (!gps) return text;
  const cities = await listActiveCities();
  const held = cities.find((c) => c.id === opts.current?.cityId);
  if (held && kmBetween(gps, held) <= CITY_MAX_REACH_KM) return { ...text, ...gps };
  return { ...text, ...gps, cityId: nearestCity(cities, gps, opts.countryIso)?.id ?? null };
}
