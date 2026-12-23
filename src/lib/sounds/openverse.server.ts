/**
 * Openverse (API officielle https://api.openverse.org/v1/audio/, jamais de
 * lecture de pages) pour la section « Musique » de l'éditeur vidéo :
 * recherche par titre, par artiste ou par style, pagination, fiche d'un son.
 *
 * Accès anonyme possible ; avec OPENVERSE_CLIENT_ID / OPENVERSE_CLIENT_SECRET
 * (ou OPENVERSE_TOKEN), le jeton relève la limite (openverse-auth.server).
 *
 * Openverse ne comprend aucun opérateur et exige tous les mots : requêtes
 * simples seulement.
 */
import { acceptLicense, type AcceptedLicense } from "@/lib/sounds/license";
import { openverseToken } from "@/lib/sounds/openverse-auth.server";
import { famousArtistIn } from "@/lib/sounds/sources.server";

const API = "https://api.openverse.org/v1/audio/";
const UA = { "User-Agent": "ShipShopSoundImport/1.0", Accept: "application/json" };

/** Catégories de la section Musique → requêtes Openverse (mots anglais). */
export const MUSIC_CATEGORIES = [
  { id: "afrobeat", label: "Afrobeat", queries: ["afrobeat", "afro"] },
  { id: "rumba", label: "Rumba", queries: ["rumba", "soukous"] },
  { id: "gospel", label: "Gospel", queries: ["gospel"] },
  { id: "instrumental", label: "Instrumental", queries: ["instrumental"] },
  { id: "hiphop", label: "Hip-hop", queries: ["hip hop", "hiphop"] },
  { id: "ambiance", label: "Ambiance", queries: ["ambient"] },
  { id: "commercial", label: "Commercial", queries: ["corporate", "commercial"] },
  { id: "acoustique", label: "Acoustique", queries: ["acoustic"] },
  { id: "traditionnelle", label: "Musique traditionnelle africaine", queries: ["kora", "african traditional"] },
] as const;
export type MusicCategoryId = (typeof MUSIC_CATEGORIES)[number]["id"];

export function musicCategory(id: string | null | undefined) {
  return MUSIC_CATEGORIES.find((c) => c.id === id) ?? null;
}

export type OpenverseTrack = {
  id: string;
  sourceKey: string;
  title: string;
  artist: string;
  creatorUrl: string | null;
  /** Page d'origine chez l'hébergeur. */
  sourceUrl: string | null;
  /** Fichier pour la préécoute (lu directement chez l'hébergeur). */
  audioUrl: string | null;
  durationMs: number | null;
  /** Licence acceptée (CC0 / CC BY), sinon null avec la raison. */
  license: AcceptedLicense | null;
  licenseRefusal: string | null;
  /** Telle qu'Openverse l'annonce (by, cc0, by-nc…). */
  licenseCode: string;
  licenseVersion: string | null;
  licenseUrl: string | null;
  provider: string;
  album: string | null;
  thumbnail: string | null;
  genres: string[];
  tags: string[];
};

type Raw = {
  id?: string;
  title?: string;
  creator?: string;
  creator_url?: string | null;
  url?: string | null;
  foreign_landing_url?: string | null;
  license?: string;
  license_version?: string | null;
  license_url?: string | null;
  provider?: string;
  source?: string;
  duration?: number | null;
  genres?: string[] | null;
  tags?: { name?: string }[] | null;
  audio_set?: { title?: string } | null;
  thumbnail?: string | null;
  mature?: boolean;
  /** music, sound_effect, pronunciation, podcast… (souvent absent). */
  category?: string | null;
};

/** Pas de la musique : prononciations, bruitages, émissions. */
const NOT_MUSIC = new Set(["pronunciation", "sound_effect", "podcast", "news", "audiobook"]);

function clean(raw: unknown, max: number) {
  return String(raw ?? "")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

/** https seulement (http réécrit pour les hébergeurs qui l'acceptent). */
function httpsUrl(raw: unknown): string | null {
  const text = String(raw ?? "").trim();
  if (!text) return null;
  try {
    const url = new URL(text.replace(/^http:\/\//i, "https://"));
    return url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
}

export function normalizeOpenverse(row: Raw): OpenverseTrack | null {
  if (!row.id || !/^[0-9a-f-]{36}$/i.test(row.id)) return null;
  if (row.category && NOT_MUSIC.has(row.category)) return null;
  const title = clean(row.title, 80) || "Sans titre";
  const artist = clean(row.creator, 60) || "Artiste inconnu";
  const accepted = acceptLicense({
    code: row.license,
    version: row.license_version,
    url: row.license_url,
  });
  let refusal = accepted.ok ? null : accepted.reason;
  if (!refusal && famousArtistIn(title, artist)) refusal = "artiste connu : droits douteux";
  if (!refusal && row.mature) refusal = "contenu réservé aux adultes";
  return {
    id: row.id,
    sourceKey: `openverse:${row.id}`,
    title,
    artist,
    creatorUrl: httpsUrl(row.creator_url),
    sourceUrl: httpsUrl(row.foreign_landing_url),
    audioUrl: httpsUrl(row.url),
    durationMs: typeof row.duration === "number" && row.duration > 0 ? Math.round(row.duration) : null,
    license: accepted.ok && !refusal ? accepted : null,
    licenseRefusal: refusal,
    licenseCode: String(row.license ?? ""),
    licenseVersion: row.license_version ? String(row.license_version) : null,
    licenseUrl: httpsUrl(row.license_url),
    provider: String(row.provider ?? row.source ?? "openverse"),
    album: clean(row.audio_set?.title, 80) || null,
    thumbnail: httpsUrl(row.thumbnail),
    genres: (row.genres ?? []).map((g) => clean(g, 30)).filter(Boolean).slice(0, 6),
    tags: (row.tags ?? []).map((t) => clean(t.name, 30)).filter(Boolean).slice(0, 12),
  };
}

export class OpenverseBusyError extends Error {
  /** Attente annoncée par Openverse (en-tête Retry-After), en secondes. */
  readonly retryAfterSec: number;
  constructor(retryAfterSec = 60) {
    super("Openverse : trop de requêtes, réessaie plus tard");
    this.name = "OpenverseBusyError";
    this.retryAfterSec = retryAfterSec;
  }
}

/**
 * Quota Openverse dépassé : plus aucun appel du même type (recherche ou
 * fiche) avant la fin de l'attente annoncée. Sans compte, la recherche est
 * limitée à 10 par jour.
 */
const busyUntil = { search: 0, detail: 0 };

async function call<T>(url: string, timeoutMs: number): Promise<T> {
  const kind = /\/v1\/audio\/[0-9a-f-]{36}\/?$/i.test(new URL(url).pathname) ? "detail" : "search";
  const waitMs = busyUntil[kind] - Date.now();
  if (waitMs > 0) throw new OpenverseBusyError(Math.ceil(waitMs / 1000));
  const token = await openverseToken();
  const headers: Record<string, string> = { ...UA };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(timeoutMs) });
  if (res.status === 429) {
    const announced = Number(res.headers.get("retry-after"));
    const retryAfterSec = Number.isFinite(announced) && announced > 0 ? Math.min(Math.ceil(announced), 86_400) : 60;
    busyUntil[kind] = Date.now() + retryAfterSec * 1000;
    throw new OpenverseBusyError(retryAfterSec);
  }
  if (res.status === 404) throw new Error("Son introuvable sur Openverse");
  if (!res.ok) throw new Error(`Openverse indisponible (${res.status})`);
  return (await res.json()) as T;
}

export type OpenverseQuery = {
  /** Texte libre (titre, mots-clés). */
  q?: string;
  /** Recherche limitée au titre. */
  title?: string;
  /** Recherche limitée à l'artiste. */
  creator?: string;
  page?: number;
  pageSize?: number;
};

/**
 * Une page Openverse. Licences CC0 et CC BY seulement (`license=by,cc0`) :
 * les autres ne sont jamais proposées.
 * Pas de filtre `category=music` : Wikimedia et ccMixter ne remplissent
 * presque jamais ce champ (il ne resterait que Jamendo). Les prononciations,
 * bruitages et émissions sont écartés ici (normalizeOpenverse). Freesound
 * (surtout des bruitages, licence vérifiable seulement avec une clé) est
 * écarté sans FREESOUND_API_KEY.
 */
export async function openversePage(query: OpenverseQuery) {
  const params = new URLSearchParams({
    license: "by,cc0",
    mature: "false",
    // 20 au plus sans jeton (au-delà : refus 401 d'Openverse).
    page_size: String(Math.max(1, Math.min(20, query.pageSize ?? 20))),
    page: String(Math.max(1, Math.min(50, query.page ?? 1))),
  });
  if (!process.env.FREESOUND_API_KEY?.trim()) params.set("excluded_source", "freesound");
  // Openverse : `q` ne se combine pas avec `title` / `creator`.
  if (query.creator) params.set("creator", query.creator.slice(0, 100));
  else if (query.title) params.set("title", query.title.slice(0, 100));
  else if (query.q) params.set("q", query.q.slice(0, 200));
  else throw new Error("Recherche vide");
  const json = await call<{ results?: Raw[]; page_count?: number; result_count?: number; page?: number }>(
    `${API}?${params}`,
    15_000,
  );
  const tracks = (json.results ?? [])
    .map(normalizeOpenverse)
    .filter((t): t is OpenverseTrack => t !== null);
  const page = Number(json.page ?? query.page ?? 1);
  const pageCount = Number(json.page_count ?? 0);
  return { tracks, page, pageCount, total: Number(json.result_count ?? 0), hasMore: page < pageCount };
}

/** Fiche d'un son (toujours relue : le serveur ne croit pas l'app). */
export async function openverseDetail(id: string): Promise<OpenverseTrack> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new Error("Son introuvable");
  const row = await call<Raw>(`${API}${id}/`, 15_000);
  const track = normalizeOpenverse(row);
  if (!track) throw new Error("Son introuvable");
  return track;
}
