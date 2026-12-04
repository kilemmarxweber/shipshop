/**
 * Itinéraire et ETA via OSRM (même moteur que /api/directions), avec cache
 * court pour ne pas appeler le service à chaque point GPS.
 * Repli : distance à vol d'oiseau + vitesse moto Kinshasa (delivery-eta).
 */
import { estimateCourierEta, kinshasaTrafficFactor } from "@/lib/delivery-eta";

export type LatLng = { lat: number; lng: number };

export type RouteResult = {
  distanceM: number;
  etaMinutes: number;
  path: LatLng[];
  source: "osrm" | "estimate";
};

const CACHE_TTL_MS = 45_000;
const cache = new Map<string, { at: number; value: RouteResult }>();

function key(from: LatLng, to: LatLng) {
  const r = (n: number) => n.toFixed(4);
  return `${r(from.lat)},${r(from.lng)}>${r(to.lat)},${r(to.lng)}`;
}

/** Réduit le tracé pour l'envoyer au téléphone (≤ ~300 points). */
function thin(path: LatLng[], max = 300) {
  if (path.length <= max) return path;
  const step = Math.ceil(path.length / max);
  const out = path.filter((_, i) => i % step === 0);
  const last = path[path.length - 1];
  if (out[out.length - 1] !== last) out.push(last);
  return out;
}

export async function routeBetween(from: LatLng, to: LatLng): Promise<RouteResult> {
  const k = key(from, to);
  const hit = cache.get(k);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.value;

  let value: RouteResult;
  try {
    const url = `https://router.project-osrm.org/route/v1/driving/${from.lng},${from.lat};${to.lng},${to.lat}?overview=full&geometries=geojson`;
    const res = await fetch(url, { signal: AbortSignal.timeout(4000) });
    if (!res.ok) throw new Error(`osrm ${res.status}`);
    const json = (await res.json()) as {
      routes?: { distance: number; duration: number; geometry: { coordinates: [number, number][] } }[];
    };
    const route = json.routes?.[0];
    if (!route) throw new Error("no route");
    // OSRM = voiture sans trafic : on applique le facteur embouteillage de Kinshasa.
    const minutes = Math.max(1, Math.ceil((route.duration / 60) * kinshasaTrafficFactor()));
    value = {
      distanceM: Math.round(route.distance),
      etaMinutes: minutes,
      path: thin(route.geometry.coordinates.map(([lng, lat]) => ({ lat, lng }))),
      source: "osrm",
    };
  } catch {
    const eta = estimateCourierEta(from.lat, from.lng, to.lat, to.lng);
    value = {
      distanceM: Math.round(eta.distanceKm * 1000),
      etaMinutes: eta.etaMinutes,
      path: [from, to],
      source: "estimate",
    };
  }
  cache.set(k, { at: Date.now(), value });
  if (cache.size > 2000) {
    const oldest = [...cache.entries()].sort((a, b) => a[1].at - b[1].at).slice(0, 500);
    for (const [k2] of oldest) cache.delete(k2);
  }
  return value;
}
