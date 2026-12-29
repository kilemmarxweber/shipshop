import { resolveCity } from "@/lib/geo/cities";
import { CITY_MAX_REACH_KM, kmBetween } from "@/lib/geo/match";
import { KINSHASA_CITY_ID } from "@/lib/geo/referential";
import { KINSHASA_CITY, KINSHASA_COMMUNES } from "@/lib/kinshasa-geo";
import { prisma, withDbRetry } from "@/lib/prisma";

export type GeoCommuneCatalog = {
  name: string;
  quartiers: string[];
  avenues: string[];
};

export function foldGeo(s: string) {
  return s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

function mergeUnique(base: string[], extra: string[]) {
  const out = [...base];
  const seen = new Set(base.map(foldGeo));
  for (const item of extra) {
    const t = item.trim();
    if (t.length < 2) continue;
    const key = foldGeo(t);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(t);
  }
  return out;
}

/** Seule Kinshasa a un catalogue livré avec le code ; les autres villes : la base. */
function seedFor(cityId: string, commune: string) {
  if (cityId !== KINSHASA_CITY_ID) return undefined;
  const key = foldGeo(commune);
  return KINSHASA_COMMUNES.find((c) => foldGeo(c.name) === key);
}

export type GeoCatalog = { city: string; communes: GeoCommuneCatalog[] };

export function listKinshasaCatalog(): Promise<GeoCatalog> {
  return listCityCatalog({ id: KINSHASA_CITY_ID, name: KINSHASA_CITY });
}

/** Communes, quartiers et avenues connus d'une ville (zones de livraison actives). */
export async function listCityCatalog(city: { id: string; name: string }): Promise<GeoCatalog> {
  const zones = await withDbRetry(() =>
    prisma.deliveryZone.findMany({
      where: { isActive: true, cityId: city.id },
      orderBy: { commune: "asc" },
    }),
  );

  const needsBackfill = zones.some(
    (z) => z.quartiers.length === 0 && z.avenues.length === 0,
  );
  if (needsBackfill && zones.length > 0) {
    await Promise.all(
      zones.map(async (z) => {
        const seed = seedFor(city.id, z.commune);
        if (!seed) return;
        const quartiers = mergeUnique(z.quartiers, seed.quartiers);
        const avenues = mergeUnique(z.avenues, seed.avenues);
        if (
          quartiers.length === z.quartiers.length &&
          avenues.length === z.avenues.length
        ) {
          return;
        }
        await withDbRetry(() =>
          prisma.deliveryZone.update({
            where: { id: z.id },
            data: { quartiers, avenues },
          }),
        );
      }),
    );
  }

  const fresh = needsBackfill
    ? await withDbRetry(() =>
        prisma.deliveryZone.findMany({
          where: { isActive: true, cityId: city.id },
          orderBy: { commune: "asc" },
        }),
      )
    : zones;

  const byName = new Map<string, GeoCommuneCatalog>();
  for (const z of fresh) {
    const seed = seedFor(city.id, z.commune);
    byName.set(foldGeo(z.commune), {
      name: z.commune,
      quartiers: mergeUnique(z.quartiers, seed?.quartiers ?? []),
      avenues: mergeUnique(z.avenues, seed?.avenues ?? []),
    });
  }
  for (const seed of city.id === KINSHASA_CITY_ID ? KINSHASA_COMMUNES : []) {
    const key = foldGeo(seed.name);
    if (byName.has(key)) continue;
    byName.set(key, {
      name: seed.name,
      quartiers: seed.quartiers,
      avenues: seed.avenues,
    });
  }

  return {
    city: city.name,
    communes: [...byName.values()].sort((a, b) =>
      a.name.localeCompare(b.name, "fr"),
    ),
  };
}

/**
 * Ajoute au catalogue un quartier ou une avenue saisis par un client.
 * Une commune inconnue n'ouvre plus de zone de livraison : elle fixerait un
 * tarif et une couverture que seule l'équipe Kwetu Shop décide.
 */
export async function saveGeoTerms(input: {
  cityId?: string;
  commune: string;
  quartier?: string;
  avenue?: string;
  lat?: number | null;
  lng?: number | null;
}): Promise<GeoCatalog> {
  const city = await resolveCity({ cityId: input.cityId ?? KINSHASA_CITY_ID });
  if (!city) throw new Error("Ville inconnue");
  const commune = foldGeo(input.commune);
  const quartier = (input.quartier ?? "").trim().slice(0, 80);
  const avenue = (input.avenue ?? "").trim().slice(0, 80);
  const elsewhere =
    input.lat != null &&
    input.lng != null &&
    kmBetween({ lat: input.lat, lng: input.lng }, city) > CITY_MAX_REACH_KM;

  const zones = elsewhere
    ? []
    : await withDbRetry(() =>
        prisma.deliveryZone.findMany({ where: { cityId: city.id, isActive: true } }),
      );
  const zone = zones.find((z) => foldGeo(z.commune) === commune);
  if (zone) {
    const seed = seedFor(city.id, zone.commune);
    const quartiers = mergeUnique(
      mergeUnique(zone.quartiers, seed?.quartiers ?? []),
      quartier ? [quartier] : [],
    );
    const avenues = mergeUnique(
      mergeUnique(zone.avenues, seed?.avenues ?? []),
      avenue ? [avenue] : [],
    );
    if (quartiers.length > zone.quartiers.length || avenues.length > zone.avenues.length) {
      await withDbRetry(() =>
        prisma.deliveryZone.update({ where: { id: zone.id }, data: { quartiers, avenues } }),
      );
    }
  }
  return listCityCatalog(city);
}
