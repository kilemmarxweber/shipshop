/**
 * Choix automatique d'un son pour un article : ambiance des photos, énergie
 * du modèle vidéo, popularité, et variété d'un article à l'autre.
 * Fonction pure, copie identique côté app : ShipShop/src/sounds/pick.ts.
 */
import { genreEnergy, type SoundIntent } from "./genres";

export type PickableTrack = {
  key: string;
  genre?: string | null;
  moods?: readonly string[] | null;
  energy?: number | null;
  uses?: number | null;
  trendScore?: number | null;
  /** Fichier déjà sur le téléphone : lecture immédiate. */
  cached?: boolean;
};

export type PickContext = {
  intent: SoundIntent;
  /** Sons posés automatiquement récemment (les plus récents d'abord). */
  recent?: readonly string[];
  /** Énergie demandée par le modèle vidéo (sinon celle de l'ambiance). */
  energy?: 1 | 2 | 3;
  /** Jamais ces sons (le son déjà posé : un nouvel import change de son). */
  exclude?: readonly string[];
  /** Aléa injecté (tests) : Math.random par défaut. */
  random?: () => number;
};

const GENRE_POINTS = [3, 2.2, 1.6];

export function scoreTrack(track: PickableTrack, ctx: PickContext) {
  let score = 0;
  const genreIndex = track.genre ? ctx.intent.genres.indexOf(track.genre as never) : -1;
  if (genreIndex >= 0) score += GENRE_POINTS[genreIndex] ?? 1.2;

  const moods = new Set(track.moods ?? []);
  const shared = ctx.intent.moods.filter((mood) => moods.has(mood)).length;
  score += Math.min(2, shared) * 0.8;

  const target = ctx.energy ?? ctx.intent.energy;
  const energy = track.energy ?? genreEnergy(track.genre);
  score += 1.5 * (1 - Math.min(2, Math.abs(energy - target)) / 2);

  score += Math.min(2.5, 0.5 * Math.log2(1 + Math.max(0, track.uses ?? 0)));
  score += Math.min(2, Math.max(0, track.trendScore ?? 0));
  if (track.cached) score += 1.2;
  if (ctx.recent?.includes(track.key)) score -= 6;
  return score;
}

/** Sons classés du plus adapté au moins adapté (sans aléa). */
export function rankSounds<T extends PickableTrack>(tracks: readonly T[], ctx: PickContext) {
  return tracks
    .map((track) => ({ track, score: scoreTrack(track, ctx) }))
    .sort((a, b) => b.score - a.score || a.track.key.localeCompare(b.track.key))
    .map((row) => row.track);
}

/** Taille du tirage : tous jusqu'à 4 sons, puis la moitié la mieux adaptée (8 au plus). */
function poolSize(count: number) {
  return count <= 4 ? count : Math.min(8, Math.max(4, Math.ceil(count / 2)));
}

/**
 * Un son tiré au sort parmi les mieux adaptés (les mieux notés un peu plus
 * souvent, mais tous ont leur chance) : chaque article a son propre son.
 * Jamais un son de `exclude`, ni (si possible) un son posé récemment.
 */
export function pickSound<T extends PickableTrack>(
  tracks: readonly T[],
  ctx: PickContext,
): T | null {
  const excluded = new Set(ctx.exclude ?? []);
  const allowed = tracks.filter((track) => !excluded.has(track.key));
  const list = allowed.length ? allowed : tracks;
  if (!list.length) return null;
  const scored = list
    .map((track) => ({ track, score: scoreTrack(track, ctx) }))
    .sort((a, b) => b.score - a.score || a.track.key.localeCompare(b.track.key));
  const recent = new Set(ctx.recent ?? []);
  const fresh = scored.filter((row) => !recent.has(row.track.key));
  const candidates = fresh.length ? fresh : scored;
  const pool = candidates.slice(0, poolSize(candidates.length));
  const floor = pool[pool.length - 1]!.score;
  const weights = pool.map((row) => 1 + (row.score - floor) / 3);
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  let roll = (ctx.random ?? Math.random)() * total;
  for (let i = 0; i < pool.length; i += 1) {
    roll -= weights[i]!;
    if (roll < 0) return pool[i]!.track;
  }
  return pool[0]!.track;
}
