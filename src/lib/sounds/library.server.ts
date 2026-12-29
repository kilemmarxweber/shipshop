/**
 * Bibliothèque de sons Kwetu Shop : créations maison et sons libres vérifiés,
 * stockés déjà coupés (60 s, refrain). Les articles pointent directement
 * vers ces sons : la popularité se compte enfin par son, pas par copie.
 */
import { createHash, randomUUID } from "crypto";

import { currentBrand } from "@/lib/brand";
import { PRODUCT_CLIP_MOOD } from "@/lib/montage";
import { prisma, withDbRetry } from "@/lib/prisma";
import { downloadSource, prepareFullTrack, prepareLibrarySound } from "@/lib/sounds/audio.server";
import { genreEnergy, guessGenre, isSoundMood, type SoundGenre } from "@/lib/sounds/genres";
import { creditLine } from "@/lib/sounds/license";
import { parseSoundQuery, rankByQuery } from "@/lib/sounds/match";
import { openverseDetail } from "@/lib/sounds/openverse.server";
import { type SoundCandidate } from "@/lib/sounds/sources.server";
import { checkOneAtSource } from "@/lib/sounds/verify.server";
import { writeUploadBuffer } from "@/lib/upload-file.server";

export const LIBRARY_SOURCES = ["SHIPSHOP", "FREE"] as const;
/** Bibliothèque rapide : extraits courts seulement (les morceaux entiers servent à l'éditeur vidéo). */
const LIBRARY_MAX_MS = 65_000;
const TREND_DAYS = 14;
/** En dessous, le son automatique tournerait en rond : le catalogue du site complète. */
const LIBRARY_MIN = 12;

/**
 * Son libre intégrable : licence relue chez l'hébergeur, jamais retiré.
 * Les créations Kwetu Shop (droits acquis) n'ont pas besoin de cette relecture.
 */
export function isUsableTrack(row: { source: string; isActive: boolean; verification: string }) {
  if (!row.isActive || row.verification === "BLOCKED") return false;
  return row.source !== "FREE" || row.verification === "SOURCE_VERIFIED";
}

/** Licence non confirmée chez l'hébergeur : préécoute et lien vers la source seulement. */
export class PreviewOnlyError extends Error {
  constructor(
    public reason: string,
    public sourceUrl: string | null,
  ) {
    super(`Préécoute seulement : ${reason}`);
    this.name = "PreviewOnlyError";
  }
}
const CACHE_MS = 5 * 60_000;

export type LibraryTrack = {
  id: string;
  title: string;
  artist: string;
  genre: string | null;
  moods: string[];
  bpm: number | null;
  energy: number;
  durationMs: number;
  audioUrl: string;
  source: string;
  license: string | null;
  licenseUrl: string | null;
  creditUrl: string | null;
  /** « Titre — Artiste · CC BY 4.0 » (null si aucun crédit requis). */
  credit: string | null;
  /** Boutiques différentes qui l'ont utilisé ces 14 derniers jours. */
  uses: number;
  trendScore: number;
};

/**
 * Anciennes versions de l'app : un son de la bibliothèque présenté dans
 * l'ancien format « archive.org » (identifiant spécial). La route
 * /api/soundtracks/clip le reconnaît et rend le son existant, sans copie.
 */
export const LEGACY_LIBRARY_ID = "shipshop-library";

export function legacyHit(track: Pick<LibraryTrack, "id" | "title" | "artist" | "audioUrl">) {
  return {
    identifier: LEGACY_LIBRARY_ID,
    file: track.id,
    title: track.title,
    artist: track.artist,
    previewUrl: track.audioUrl,
    hookMs: 0,
  };
}

const trackSelect = {
  id: true,
  title: true,
  artist: true,
  genre: true,
  moods: true,
  bpm: true,
  energy: true,
  durationMs: true,
  audioUrl: true,
  source: true,
  license: true,
  licenseUrl: true,
  creditUrl: true,
  trendScore: true,
} as const;

/** Nombre de boutiques différentes par son, sur les 14 derniers jours. */
async function recentShopUses(ids: string[]) {
  if (!ids.length) return new Map<string, number>();
  const since = new Date(Date.now() - TREND_DAYS * 86_400_000);
  const rows = await withDbRetry(() =>
    prisma.product.groupBy({
      by: ["soundtrackId", "shopId"],
      where: { soundtrackId: { in: ids }, createdAt: { gte: since } },
    }),
  );
  const uses = new Map<string, number>();
  for (const row of rows) {
    if (!row.soundtrackId) continue;
    uses.set(row.soundtrackId, (uses.get(row.soundtrackId) ?? 0) + 1);
  }
  return uses;
}

let cached: { at: number; version: string; tracks: LibraryTrack[] } | null = null;

export function invalidateLibraryCache() {
  cached = null;
}

const sameSound = (row: { title: string; artist: string }) => `${row.title}|${currentBrand(row.artist)}`.trim().toLowerCase();

/**
 * Catalogue Kwetu Shop d'origine (celui de GET /api/soundtracks, sans les trois
 * jingles de 10 s). Un son refusé ou retiré dans la bibliothèque n'y revient
 * pas par sa copie du catalogue.
 */
async function siteCatalog(known: { title: string; artist: string }[]) {
  const [rows, refused] = await withDbRetry(() =>
    Promise.all([
      prisma.soundtrack.findMany({
        where: {
          isActive: true,
          source: "LEGACY",
          userId: null,
          mood: { not: PRODUCT_CLIP_MOOD },
          durationMs: { lte: LIBRARY_MAX_MS },
          verification: { notIn: ["BLOCKED", "REJECTED"] },
        },
        select: { ...trackSelect, mood: true },
        orderBy: { createdAt: "asc" },
        take: 100,
      }),
      prisma.soundtrack.findMany({
        where: { verification: { in: ["BLOCKED", "REJECTED"] } },
        select: { title: true, artist: true },
      }),
    ]),
  );
  const skip = new Set([...known, ...refused].map(sameSound));
  return rows
    .filter((row) => !skip.has(sameSound(row)))
    .map(({ mood, ...row }) => ({
      ...row,
      genre: row.genre ?? guessGenre(`${mood} ${row.title}`) ?? (/\bafro\b/i.test(mood) ? "afrobeats" : null),
    }));
}

/** Catalogue complet (≈ 100 sons), mis en cache 5 min, avec une version. */
export async function listLibrary(): Promise<{ version: string; tracks: LibraryTrack[] }> {
  if (cached && Date.now() - cached.at < CACHE_MS) return cached;
  const verified = await withDbRetry(() =>
    prisma.soundtrack.findMany({
      where: {
        isActive: true,
        source: { in: [...LIBRARY_SOURCES] },
        durationMs: { lte: LIBRARY_MAX_MS },
        verification: { not: "BLOCKED" },
        // Sons libres : licence confirmée chez l'hébergeur seulement.
        OR: [{ source: { not: "FREE" } }, { verification: "SOURCE_VERIFIED" }],
      },
      select: trackSelect,
      orderBy: [{ trendScore: "desc" }, { createdAt: "asc" }],
      take: 400,
    }),
  );
  const rows = verified.length < LIBRARY_MIN ? [...verified, ...(await siteCatalog(verified))] : verified;
  const uses = await recentShopUses(rows.map((row) => row.id));
  const tracks = rows
    .map((row): LibraryTrack => ({
      ...row,
      artist: currentBrand(row.artist),
      energy: row.energy ?? genreEnergy(row.genre),
      credit: creditLine(row),
      uses: uses.get(row.id) ?? 0,
    }))
    .sort((a, b) => b.uses + b.trendScore - (a.uses + a.trendScore));
  const version = createHash("sha1")
    .update(tracks.map((t) => `${t.id}:${t.audioUrl}:${t.uses}:${t.trendScore}`).join("|"))
    .digest("hex")
    .slice(0, 16);
  cached = { at: Date.now(), version, tracks };
  return cached;
}

/** Tendances : les plus utilisés par des boutiques différentes, puis la mise en avant. */
export async function popularLibrary(limit = 12) {
  const { tracks } = await listLibrary();
  return tracks.slice(0, limit);
}

/**
 * Recherche intelligente dans la bibliothèque (titre, artiste, genre,
 * ambiances) : mot partiel, fautes, synonymes, filtre instrumental
 * (src/lib/sounds/match).
 */
export async function searchLibrary(
  query: string,
  limit = 20,
  opts?: { instrumental?: boolean },
) {
  const parsed = parseSoundQuery(query, opts);
  if (!parsed.terms.length && !parsed.instrumental) return [];
  const { tracks } = await listLibrary();
  return rankByQuery(tracks, (track) => track, parsed).slice(0, limit);
}

export type LibraryMeta = {
  source: (typeof LIBRARY_SOURCES)[number];
  sourceKey: string;
  title: string;
  artist: string;
  genre: SoundGenre | null;
  moods?: string[];
  energy?: number | null;
  bpm?: number | null;
  license?: string | null;
  licenseUrl?: string | null;
  creditUrl?: string | null;
  trendScore?: number;
  provider?: string | null;
  creatorUrl?: string | null;
  audioSourceUrl?: string | null;
  licenseVersion?: string | null;
  /** Absent : inchangé (UNVERIFIED pour un nouveau son, à vérifier par sounds-verify). */
  verification?: "SOURCE_VERIFIED" | "OPENVERSE_ONLY" | "UNVERIFIED" | "REJECTED";
  verifiedAt?: Date | null;
  /** Morceau entier (éditeur vidéo) au lieu de l'extrait de 60 s. */
  full?: boolean;
};

/**
 * Prépare le fichier (coupe au refrain, volume, fondus) puis l'enregistre.
 * Même `sourceKey` : la fiche existante est mise à jour, jamais dupliquée.
 */
export async function saveLibrarySound(input: Buffer, meta: LibraryMeta) {
  const prepared = meta.full ? await prepareFullTrack(input) : await prepareLibrarySound(input);
  const saved = await writeUploadBuffer(`sounds/${randomUUID()}.m4a`, prepared.buffer);
  const data = {
    title: meta.title.slice(0, 80),
    artist: meta.artist.slice(0, 60),
    mood: meta.genre ?? "library",
    durationMs: prepared.durationMs,
    audioUrl: saved.url,
    isActive: true,
    source: meta.source,
    genre: meta.genre,
    moods: (meta.moods ?? []).filter(isSoundMood),
    bpm: meta.bpm ?? prepared.bpm,
    energy: meta.energy ?? genreEnergy(meta.genre),
    // Extrait : déjà coupé au refrain. Morceau entier : position du refrain.
    hookMs: meta.full ? prepared.sourceHookMs : 0,
    license: meta.license ?? null,
    licenseUrl: meta.licenseUrl ?? null,
    creditUrl: meta.creditUrl ?? null,
    trendScore: meta.trendScore ?? 0,
    ...(meta.provider !== undefined ? { provider: meta.provider } : {}),
    ...(meta.creatorUrl !== undefined ? { creatorUrl: meta.creatorUrl } : {}),
    ...(meta.audioSourceUrl !== undefined ? { audioSourceUrl: meta.audioSourceUrl } : {}),
    ...(meta.licenseVersion !== undefined ? { licenseVersion: meta.licenseVersion } : {}),
    ...(meta.verification !== undefined
      ? { verification: meta.verification, verifiedAt: meta.verifiedAt ?? new Date() }
      : {}),
  };
  const row = await withDbRetry(() =>
    prisma.soundtrack.upsert({
      where: { sourceKey: meta.sourceKey },
      create: { ...data, sourceKey: meta.sourceKey },
      update: data,
      select: trackSelect,
    }),
  );
  invalidateLibraryCache();
  return { row, prepared };
}

/** Clé d'un morceau entier (éditeur vidéo) : à côté de l'extrait de 60 s. */
export function fullTrackKey(sourceKey: string) {
  return `${sourceKey}#full`;
}

/**
 * Un son libre trouvé en ligne : importé une fois (licence confirmée chez
 * l'hébergeur seulement), puis réutilisé. `full` : morceau entier pour
 * l'éditeur vidéo (10 min au plus) au lieu de l'extrait de 60 s.
 */
export async function importCandidate(candidate: SoundCandidate, opts?: { full?: boolean }) {
  if (candidate.verification !== "SOURCE_VERIFIED") {
    throw new PreviewOnlyError("licence non confirmée chez l'hébergeur", candidate.creditUrl || null);
  }
  const sourceKey = opts?.full ? fullTrackKey(candidate.sourceKey) : candidate.sourceKey;
  const state = await withDbRetry(() =>
    prisma.soundtrack.findUnique({
      where: { sourceKey },
      select: { isActive: true, verification: true, blockedReason: true },
    }),
  );
  if (state?.verification === "BLOCKED") {
    throw new PreviewOnlyError(`son retiré${state.blockedReason ? ` (${state.blockedReason})` : ""}`, candidate.creditUrl || null);
  }
  if (state?.isActive && state.verification === "SOURCE_VERIFIED") {
    const row = await withDbRetry(() =>
      prisma.soundtrack.findUnique({ where: { sourceKey }, select: trackSelect }),
    );
    if (row) return row;
  }
  const buffer = await downloadSource(candidate.audioUrl);
  const { row } = await saveLibrarySound(buffer, {
    source: "FREE",
    sourceKey,
    title: candidate.title,
    artist: candidate.artist,
    genre: candidate.genre,
    license: candidate.license.code,
    licenseUrl: candidate.license.url,
    creditUrl: candidate.creditUrl,
    provider: candidate.provider,
    creatorUrl: candidate.creatorUrl ?? null,
    audioSourceUrl: candidate.audioUrl,
    licenseVersion: licenseVersionOf(candidate.license.code),
    verification: "SOURCE_VERIFIED",
    verifiedAt: candidate.verifiedAt ?? new Date(),
    full: opts?.full,
  });
  return row;
}

/** CC-BY-4.0 → 4.0, CC0-1.0 → 1.0. */
export function licenseVersionOf(code: string) {
  return /(\d\.\d)$/.exec(code)?.[1] ?? null;
}

/**
 * Relit sur Openverse un son choisi dans « Chercher un son » ou dans la
 * section Musique, puis relit sa licence chez l'hébergeur d'origine : le
 * serveur ne croit jamais la licence ni l'adresse envoyées par l'app.
 * Lève PreviewOnlyError si la licence n'est pas confirmée.
 */
export async function resolveCandidate(sourceKey: string): Promise<SoundCandidate> {
  const [kind, ...rest] = sourceKey.split(":");
  if (kind !== "openverse") throw new Error("Son introuvable");
  const track = await openverseDetail(rest.join(":"));
  if (!track.license) {
    throw new PreviewOnlyError(track.licenseRefusal ?? "licence non acceptée", track.sourceUrl);
  }
  if (!track.audioUrl) throw new Error("Son introuvable");
  const check = await checkOneAtSource({ landingUrl: track.sourceUrl, expected: track.license });
  if (check.status !== "SOURCE_VERIFIED" || !check.license) {
    throw new PreviewOnlyError(check.reason ?? "licence non confirmée chez l'hébergeur", track.sourceUrl);
  }
  return {
    sourceKey,
    title: (check.title || track.title).slice(0, 80),
    artist: (check.artist || track.artist).slice(0, 60),
    // Fichier indiqué par l'hébergeur d'abord (plus sûr que la copie d'index).
    audioUrl: check.audioUrl ?? track.audioUrl,
    creditUrl: check.sourceUrl ?? track.sourceUrl ?? "",
    license: check.license,
    genre: guessGenre([track.title, ...track.genres, ...track.tags].join(" ")),
    tags: track.tags,
    durationMs: track.durationMs,
    provider: track.provider,
    album: track.album,
    creatorUrl: check.creatorUrl ?? track.creatorUrl,
    verification: "SOURCE_VERIFIED",
    verifiedAt: check.checkedAt,
  };
}
