/**
 * Recherche de sons libres pour la bibliothèque : Openverse et archive.org,
 * licences vérifiées (CC0 / CC BY seulement). Utilisé par le script
 * d'import (jamais pendant une publication) et par « Chercher un son ».
 */
import { guessGenre, type SoundGenre } from "@/lib/sounds/genres";
import { acceptLicense, type AcceptedLicense } from "@/lib/sounds/license";
import {
  archiveDownloadUrl,
  safeArchiveFileName,
  safeArchiveIdentifier,
} from "@/lib/soundtrack-search.server";

export type SoundCandidate = {
  sourceKey: string;
  title: string;
  artist: string;
  audioUrl: string;
  creditUrl: string;
  license: AcceptedLicense;
  genre: SoundGenre | null;
  tags: string[];
  durationMs: number | null;
  provider: string;
  /** Album (Openverse `audio_set`), s'il est connu. */
  album?: string | null;
  /** Page de l'auteur (attribution). */
  creatorUrl?: string | null;
  /** Relecture de la licence chez l'hébergeur (verify.server). */
  verification?: "SOURCE_VERIFIED" | "OPENVERSE_ONLY" | "UNVERIFIED" | "REJECTED";
  verifiedAt?: Date | null;
};

export type RefusedCandidate = { title: string; reason: string; creditUrl?: string };

const UA = { "User-Agent": "ShipShopSoundImport/1.0", Accept: "application/json" };

/**
 * Artistes très connus : un fichier à leur nom marqué « CC » est presque
 * toujours une mise en ligne sans droit. Refusé d'office.
 */
const FAMOUS = /\b(burna ?boy|wizkid|davido|rema|tems|asake|ayra ?starr|tiwa ?savage|fally ?ipupa|koffi|ferre ?gola|innoss'?b|gims|dadju|aya nakamura|drake|rihanna|beyonc|chris brown|the weeknd|tyla|uncle waffles|kabza|dj maphorisa|focalistic|black sherif|diamond platnumz|olamide|fireboy|omah lay|ckay|kizz daniel|joeboy|bnxn|ruger|victony|seyi vibez|shallipopi)\b/i;

const ENTITIES: Record<string, string> = { amp: "&", quot: '"', apos: "'", lt: "<", gt: ">", nbsp: " " };

/** Titres en ligne parfois encodés en HTML (« don&#039;t ») : décodés. */
function decodeEntities(text: string) {
  return text.replace(/&(#\d{1,6}|#x[0-9a-f]{1,6}|[a-z]+);/gi, (whole, code: string) => {
    if (code[0] !== "#") return ENTITIES[code.toLowerCase()] ?? whole;
    const value = code[1] === "x" || code[1] === "X" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
    return value > 0 && value <= 0x10ffff ? String.fromCodePoint(value) : whole;
  });
}

function cleanText(raw: unknown, max: number) {
  const text = Array.isArray(raw) ? String(raw[0] ?? "") : String(raw ?? "");
  return decodeEntities(text).replace(/\s+/g, " ").trim().slice(0, max);
}

export function famousArtistIn(...texts: string[]) {
  return texts.some((text) => FAMOUS.test(text));
}

type OpenverseResult = {
  id?: string;
  title?: string;
  creator?: string;
  url?: string;
  foreign_landing_url?: string;
  license?: string;
  license_version?: string;
  license_url?: string;
  provider?: string;
  duration?: number | null;
  genres?: string[] | null;
  tags?: { name?: string }[] | null;
  audio_set?: { title?: string } | null;
};

/**
 * Openverse : musique sous CC0 / CC BY. Licence choisie par l'artiste sur la
 * plateforme d'origine (Jamendo, ccMixter…) : source fiable.
 */
export async function searchOpenverse(
  query: string,
  opts?: { page?: number; pageSize?: number; token?: string },
): Promise<{ accepted: SoundCandidate[]; refused: RefusedCandidate[] }> {
  const params = new URLSearchParams({
    // 200 : limite Openverse (requête élargie de src/lib/sounds/match).
    q: query.slice(0, 200),
    license: "by,cc0",
    category: "music",
    page_size: String(Math.min(50, opts?.pageSize ?? 20)),
    page: String(opts?.page ?? 1),
    mature: "false",
  });
  const headers: Record<string, string> = { ...UA };
  if (opts?.token) headers.Authorization = `Bearer ${opts.token}`;
  const res = await fetch(`https://api.openverse.org/v1/audio/?${params}`, {
    headers,
    signal: AbortSignal.timeout(20_000),
  });
  if (res.status === 429) throw new Error("Openverse : trop de requêtes, réessaie plus tard");
  if (!res.ok) throw new Error(`Openverse indisponible (${res.status})`);
  const json = (await res.json()) as { results?: OpenverseResult[] };
  const accepted: SoundCandidate[] = [];
  const refused: RefusedCandidate[] = [];
  for (const row of json.results ?? []) {
    const title = cleanText(row.title, 80) || "Sans titre";
    const artist = cleanText(row.creator, 60) || "Artiste";
    const creditUrl = String(row.foreign_landing_url ?? "");
    const license = acceptLicense({
      code: row.license,
      version: row.license_version,
      url: row.license_url,
    });
    if (!license.ok) {
      refused.push({ title, reason: license.reason, creditUrl });
      continue;
    }
    if (!row.id || !row.url || !/^https:\/\//.test(row.url)) {
      refused.push({ title, reason: "pas de fichier audio", creditUrl });
      continue;
    }
    if (famousArtistIn(title, artist)) {
      refused.push({ title, reason: "artiste connu : droits douteux", creditUrl });
      continue;
    }
    const tags = (row.tags ?? []).map((tag) => String(tag.name ?? "")).filter(Boolean);
    accepted.push({
      sourceKey: `openverse:${row.id}`,
      title,
      artist,
      audioUrl: row.url,
      creditUrl,
      license,
      genre: guessGenre([title, ...(row.genres ?? []), ...tags, query].join(" ")),
      tags: tags.slice(0, 12),
      durationMs: typeof row.duration === "number" ? row.duration : null,
      provider: String(row.provider ?? "openverse"),
      album: cleanText(row.audio_set?.title, 80) || null,
    });
  }
  return { accepted, refused };
}

type ArchiveDoc = {
  identifier?: string;
  title?: string;
  creator?: string | string[];
  licenseurl?: string;
  subject?: string | string[];
};

type ArchiveFile = { name?: string; format?: string; size?: string; length?: string };

const ARCHIVE_FORMATS = ["VBR MP3", "128Kbps MP3", "MP3", "64Kbps MP3", "Ogg Vorbis", "Flac"];

/**
 * archive.org : fiches marquées CC0 / CC BY. La licence y est déclarée par la
 * personne qui met en ligne, souvent à tort : réservé au script d'import,
 * avec relecture à la main. Jamais proposé en direct aux utilisateurs.
 */
export async function searchArchive(
  query: string,
  opts?: { rows?: number; maxItems?: number },
): Promise<{ accepted: SoundCandidate[]; refused: RefusedCandidate[] }> {
  const params = new URLSearchParams({
    q: `mediatype:audio AND (${query.slice(0, 120)})`,
    rows: String(Math.min(500, opts?.rows ?? 300)),
    output: "json",
  });
  for (const field of ["identifier", "title", "creator", "licenseurl", "subject"]) {
    params.append("fl[]", field);
  }
  params.append("sort[]", "downloads desc");
  const res = await fetch(`https://archive.org/advancedsearch.php?${params}`, {
    headers: UA,
    signal: AbortSignal.timeout(40_000),
  });
  if (!res.ok) throw new Error(`archive.org indisponible (${res.status})`);
  const json = (await res.json()) as { response?: { docs?: ArchiveDoc[] } };
  const accepted: SoundCandidate[] = [];
  const refused: RefusedCandidate[] = [];
  for (const doc of json.response?.docs ?? []) {
    if (accepted.length >= (opts?.maxItems ?? 20)) break;
    if (!doc.licenseurl) continue;
    const identifier = safeArchiveIdentifier(doc.identifier ?? "");
    if (!identifier) continue;
    const title = cleanText(doc.title, 80) || identifier;
    const artist = cleanText(doc.creator, 60) || "Artiste";
    const creditUrl = `https://archive.org/details/${identifier}`;
    const license = acceptLicense({ url: doc.licenseurl });
    if (!license.ok) {
      refused.push({ title, reason: license.reason, creditUrl });
      continue;
    }
    if (famousArtistIn(title, artist)) {
      refused.push({ title, reason: "artiste connu : droits douteux", creditUrl });
      continue;
    }
    const meta = await fetch(`https://archive.org/metadata/${identifier}`, {
      headers: UA,
      signal: AbortSignal.timeout(20_000),
    })
      .then((r) => (r.ok ? (r.json() as Promise<{ files?: ArchiveFile[] }>) : null))
      .catch(() => null);
    const files = (meta?.files ?? [])
      .filter((file) => file.name && ARCHIVE_FORMATS.includes(file.format ?? ""))
      .filter((file) => Number(file.size ?? 0) < 40 * 1024 * 1024)
      .sort(
        (a, b) =>
          ARCHIVE_FORMATS.indexOf(a.format ?? "") - ARCHIVE_FORMATS.indexOf(b.format ?? ""),
      );
    // Un album entier : un son par fiche suffit (le premier morceau).
    const file = files.find((row) => safeArchiveFileName(row.name ?? ""));
    if (!file?.name) {
      refused.push({ title, reason: "pas de fichier audio", creditUrl });
      continue;
    }
    const subjects = Array.isArray(doc.subject) ? doc.subject : [doc.subject ?? ""];
    const lengthSec = Number(file.length ?? 0);
    accepted.push({
      sourceKey: `archive:${identifier}:${file.name}`,
      title,
      artist,
      audioUrl: archiveDownloadUrl(identifier, file.name),
      creditUrl,
      license,
      genre: guessGenre([title, ...subjects, query].join(" ")),
      tags: subjects.map((s) => String(s)).filter(Boolean).slice(0, 12),
      durationMs: Number.isFinite(lengthSec) && lengthSec > 0 ? Math.round(lengthSec * 1000) : null,
      provider: "archive.org",
    });
  }
  return { accepted, refused };
}
