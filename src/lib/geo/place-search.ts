import { geoSlug } from "@/lib/kinshasa-geo";

export type PlaceHit = {
  name: string;
  /** Code ISO 3166-2 et nom, quand OpenStreetMap les donne. */
  province: { id: string; name: string } | null;
  lat: number;
  lng: number;
};

type NominatimHit = {
  name?: string;
  lat?: string;
  lon?: string;
  address?: Record<string, string | undefined>;
};

export const PROVINCE_ID = /^[A-Z]{2}-[A-Z0-9]{1,3}$/;

/** Réponse OpenStreetMap → villes distinctes du pays. */
export function parsePlaceHits(hits: NominatimHit[], countryIso: string): PlaceHit[] {
  const seen = new Set<string>();
  const out: PlaceHit[] = [];
  for (const hit of hits) {
    const a = hit.address ?? {};
    const name = (hit.name || a.city || a.town || a.village || "").trim().slice(0, 80);
    const lat = Number(hit.lat);
    const lng = Number(hit.lon);
    if (a.country_code?.toUpperCase() !== countryIso || !geoSlug(name)) continue;
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    const id = a["ISO3166-2-lvl4"] ?? a["ISO3166-2-lvl3"] ?? "";
    const provinceName = (a.state ?? a.region ?? a.province ?? "").trim().slice(0, 80);
    const province =
      PROVINCE_ID.test(id) && id.startsWith(countryIso) && provinceName.length > 1 ? { id, name: provinceName } : null;
    const key = `${geoSlug(name)}|${province?.id ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ name, province, lat, lng });
  }
  return out;
}

/** Villes d'un pays portant ce nom. Lève une erreur si le service ne répond pas. */
export async function searchPlaces(countryIso: string, name: string): Promise<PlaceHit[]> {
  const url = new URL("https://nominatim.openstreetmap.org/search");
  url.search = new URLSearchParams({
    format: "jsonv2",
    city: name,
    countrycodes: countryIso.toLowerCase(),
    addressdetails: "1",
    "accept-language": "fr",
    limit: "10",
  }).toString();
  const res = await fetch(url, {
    headers: { Accept: "application/json", "User-Agent": "city-lookup/1.0" },
    signal: AbortSignal.timeout(8_000),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`Recherche de ville indisponible (${res.status})`);
  return parsePlaceHits((await res.json()) as NominatimHit[], countryIso);
}
