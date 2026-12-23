/**
 * Résultats de la section « Musique » de l'éditeur vidéo : sons Openverse
 * réels, licence relue à la source, et décision claire pour chaque son :
 * « Ajouter à ma vidéo » (addable) ou « Préécoute seulement » (raison).
 */
import { prisma, withDbRetry } from "@/lib/prisma";
import { SOURCE_MAX_SECONDS } from "@/lib/sounds/audio.server";
import { creditLine } from "@/lib/sounds/license";
import {
  musicCategory,
  openverseDetail,
  openversePage,
  type OpenverseQuery,
  type OpenverseTrack,
} from "@/lib/sounds/openverse.server";
import { checkAtSource, type SourceCheck } from "@/lib/sounds/verify.server";

export type MusicItem = {
  sourceKey: string;
  id: string;
  title: string;
  artist: string;
  creatorUrl: string | null;
  sourceUrl: string | null;
  /** Préécoute : lue directement chez l'hébergeur, jamais copiée. */
  audioUrl: string | null;
  durationMs: number | null;
  license: { code: string; label: string; url: string; version: string | null } | null;
  /** Licence annoncée par Openverse (affichée même si refusée). */
  licenseCode: string;
  provider: string;
  album: string | null;
  thumbnail: string | null;
  /** « Titre — Artiste · CC BY 4.0 » (null pour CC0). */
  credit: string | null;
  addable: boolean;
  verification: SourceCheck["status"] | "BLOCKED";
  /** Pourquoi le son n'est pas intégrable. */
  reason: string | null;
  verifiedAt: string | null;
};

const MAX_MS = SOURCE_MAX_SECONDS * 1000;

/** Décide pour chaque son, avec la licence relue chez l'hébergeur. */
export async function toMusicItems(tracks: OpenverseTrack[], opts?: { budgetMs?: number }) {
  const known = tracks.length
    ? await withDbRetry(() =>
        prisma.soundtrack.findMany({
          where: { sourceKey: { in: tracks.map((t) => t.sourceKey) } },
          select: { sourceKey: true, verification: true, blockedReason: true, isActive: true },
        }),
      ).catch(() => [])
    : [];
  const stored = new Map(known.map((row) => [row.sourceKey!, row]));
  const toCheck = tracks.filter((t) => t.license && stored.get(t.sourceKey)?.verification !== "BLOCKED");
  const checks = await checkAtSource(
    toCheck.map((t) => ({ landingUrl: t.sourceUrl, expected: t.license })),
    { budgetMs: opts?.budgetMs ?? 6_000 },
  );
  const byKey = new Map(toCheck.map((t, i) => [t.sourceKey, checks[i]!]));

  return tracks.map((track): MusicItem => {
    const row = stored.get(track.sourceKey);
    const check = byKey.get(track.sourceKey);
    const license = check?.license ?? track.license;
    let verification: MusicItem["verification"] = check?.status ?? "REJECTED";
    let reason: string | null = check?.reason ?? track.licenseRefusal ?? "licence non acceptée";
    if (row?.verification === "BLOCKED") {
      verification = "BLOCKED";
      reason = `son retiré${row.blockedReason ? ` (${row.blockedReason})` : ""}`;
    } else if (!track.audioUrl) {
      reason = "pas de fichier audio";
    } else if (track.durationMs && track.durationMs > MAX_MS) {
      reason = "trop long (plus de 10 min)";
    }
    const addable =
      verification === "SOURCE_VERIFIED" &&
      Boolean(license) &&
      Boolean(track.audioUrl) &&
      !(track.durationMs && track.durationMs > MAX_MS);
    const title = check?.title || track.title;
    const artist = check?.artist || track.artist;
    return {
      sourceKey: track.sourceKey,
      id: track.id,
      title,
      artist,
      creatorUrl: check?.creatorUrl ?? track.creatorUrl,
      sourceUrl: check?.sourceUrl ?? track.sourceUrl,
      audioUrl: track.audioUrl,
      durationMs: track.durationMs,
      license: license
        ? {
            code: license.code,
            label: license.label,
            url: license.url,
            version: license.code.startsWith("CC-BY-") ? license.code.slice(6) : license.code === "CC0-1.0" ? "1.0" : null,
          }
        : null,
      licenseCode: track.licenseCode,
      provider: track.provider,
      album: track.album,
      thumbnail: track.thumbnail,
      credit: license ? creditLine({ title, artist, license: license.code }) : null,
      addable,
      verification,
      reason: addable ? null : reason,
      verifiedAt: check?.status === "SOURCE_VERIFIED" ? check.checkedAt.toISOString() : null,
    };
  });
}

export type MusicSearchInput = {
  text: string;
  mode: "title" | "artist";
  category: string | null;
  page: number;
};

/** Requêtes Openverse simples pour une recherche (2 au plus, en parallèle). */
export function musicQueries(input: MusicSearchInput): OpenverseQuery[] {
  const text = input.text.trim().slice(0, 100);
  const category = musicCategory(input.category);
  const page = input.page;
  if (text && input.mode === "artist") return [{ creator: text, page }];
  if (text && category) return [{ q: `${text} ${category.queries[0]}`, page }];
  if (text) return [{ title: text, page }, { q: text, page }];
  if (category) return category.queries.slice(0, 2).map((q) => ({ q, page }));
  return [];
}

const CACHE = new Map<string, { at: number; ttl: number; tracks: OpenverseTrack[]; hasMore: boolean }>();

/**
 * Recherche complète. Les résultats Openverse sont gardés en mémoire (6 h
 * avec des résultats, 30 min sans ; jamais les erreurs). La décision
 * « intégrable » est refaite à chaque fois (vérifications gardées 24 h,
 * retrait d'un son pris en compte tout de suite).
 */
export async function searchMusic(input: MusicSearchInput) {
  const queries = musicQueries(input);
  if (!queries.length) return { items: [] as MusicItem[], hasMore: false };
  const key = JSON.stringify(queries);
  const hit = CACHE.get(key);
  if (hit && Date.now() - hit.at < hit.ttl) return rank(await toMusicItems(hit.tracks), hit.hasMore);

  const settled = await Promise.allSettled(queries.map((q) => openversePage({ ...q, pageSize: 20 })));
  const failures = settled.filter((r): r is PromiseRejectedResult => r.status === "rejected");
  if (failures.length === settled.length) throw failures[0]!.reason;
  const seen = new Set<string>();
  const tracks: OpenverseTrack[] = [];
  let hasMore = false;
  for (const result of settled) {
    if (result.status !== "fulfilled") continue;
    hasMore ||= result.value.hasMore;
    for (const track of result.value.tracks) {
      if (seen.has(track.sourceKey)) continue;
      seen.add(track.sourceKey);
      tracks.push(track);
    }
  }
  if (CACHE.size > 300) CACHE.delete(CACHE.keys().next().value!);
  CACHE.set(key, { at: Date.now(), ttl: tracks.length ? 6 * 3_600_000 : 30 * 60_000, tracks, hasMore });
  return rank(await toMusicItems(tracks), hasMore);
}

/** Intégrables d'abord ; l'ordre d'Openverse (pertinence) est gardé ensuite. */
function rank(items: MusicItem[], hasMore: boolean) {
  return { items: [...items].sort((a, b) => Number(b.addable) - Number(a.addable)), hasMore };
}

export async function musicDetail(id: string) {
  const track = await openverseDetail(id);
  const [item] = await toMusicItems([track], { budgetMs: 15_000 });
  return item!;
}
