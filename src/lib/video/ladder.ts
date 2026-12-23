/**
 * Paliers de qualité (calcul pur, sans ffmpeg).
 *
 * - vidéos courtes (≤ 60 s) : MP4 480p + 720p ;
 * - vidéos longues : HLS 360p / 480p / 720p (+ un MP4 480p de secours) ;
 * - jamais d'agrandissement : une source 480p ne donne pas de 720p ;
 * - dimensions paires (exigé par H.264 4:2:0), orientation conservée ;
 * - 30 images/s au plus.
 */
export type VideoKind = "SHORT" | "LONG";

export type Rung = {
  label: string;
  /** Petit côté en pixels (480 pour « 480p », en portrait comme en paysage). */
  short: number;
  videoKbps: number;
  audioKbps: number;
  profile: "main" | "high";
};

export const LADDER: readonly Rung[] = [
  { label: "360p", short: 360, videoKbps: 600, audioKbps: 64, profile: "main" },
  { label: "480p", short: 480, videoKbps: 1000, audioKbps: 96, profile: "main" },
  { label: "720p", short: 720, videoKbps: 2000, audioKbps: 128, profile: "high" },
];

const RUNGS_BY_KIND: Record<VideoKind, readonly string[]> = {
  SHORT: ["480p", "720p"],
  LONG: ["360p", "480p", "720p"],
};

export const MAX_FPS = 30;
/** Débit vidéo minimal d'une petite source (évite une image en bouillie). */
const MIN_VIDEO_KBPS = 250;

export type SourceInfo = {
  width: number;
  height: number;
  fps: number | null;
  hasAudio: boolean;
};

export type PlannedRendition = {
  label: string;
  width: number;
  height: number;
  fps: number;
  videoKbps: number;
  /** Débit plafond (CRF plafonné) et tampon du décodeur (2 × plafond). */
  maxrateKbps: number;
  bufsizeKbps: number;
  /** null : pas de piste son. */
  audioKbps: number | null;
  profile: "main" | "high";
};

function even(n: number) {
  return Math.max(2, Math.round(n / 2) * 2);
}

/** Cadence de sortie : celle de la source, plafonnée à 30 (30 si inconnue). */
export function outputFps(fps: number | null | undefined) {
  if (!fps || !Number.isFinite(fps) || fps <= 0) return MAX_FPS;
  return Math.max(1, Math.min(MAX_FPS, Math.round(fps * 1000) / 1000));
}

/** Faut-il forcer la cadence (source > 30 i/s ou cadence inconnue) ? */
export function needsFpsFilter(fps: number | null | undefined) {
  return !fps || !Number.isFinite(fps) || fps > MAX_FPS + 0.5;
}

function sizeFor(src: SourceInfo, short: number) {
  const srcShort = Math.min(src.width, src.height);
  const srcLong = Math.max(src.width, src.height);
  const outShort = even(short);
  const outLong = even((srcLong * short) / srcShort);
  return src.width >= src.height
    ? { width: outLong, height: outShort }
    : { width: outShort, height: outLong };
}

function rendition(
  src: SourceInfo,
  label: string,
  short: number,
  videoKbps: number,
  audioKbps: number,
  profile: "main" | "high",
): PlannedRendition {
  const { width, height } = sizeFor(src, short);
  return {
    label,
    width,
    height,
    fps: outputFps(src.fps),
    videoKbps,
    maxrateKbps: videoKbps,
    bufsizeKbps: videoKbps * 2,
    audioKbps: src.hasAudio ? audioKbps : null,
    profile,
  };
}

/** Versions à fabriquer, de la plus légère à la plus lourde. */
export function planRenditions(
  src: SourceInfo,
  kind: VideoKind,
): PlannedRendition[] {
  const srcShort = Math.min(src.width, src.height);
  if (!(srcShort > 0) || !Number.isFinite(srcShort)) return [];
  const wanted = LADDER.filter((r) => RUNGS_BY_KIND[kind].includes(r.label));
  const kept = wanted.filter((r) => r.short <= srcShort);
  if (kept.length) {
    return kept.map((r) =>
      rendition(src, r.label, r.short, r.videoKbps, r.audioKbps, r.profile),
    );
  }
  // Source plus petite que le premier palier : une seule version à sa taille,
  // débit réduit selon la surface.
  const base = wanted[0];
  const short = even(srcShort);
  const ratio = (short / base.short) ** 2;
  return [
    rendition(
      src,
      `${short}p`,
      short,
      Math.max(MIN_VIDEO_KBPS, Math.round(base.videoKbps * ratio)),
      base.audioKbps,
      "main",
    ),
  ];
}

/** Instant de la miniature : 1 s, ou le tiers d'une vidéo très courte. */
export function posterSeekSeconds(durationMs: number | null | undefined) {
  if (!durationMs || durationMs <= 0) return 0;
  return Math.round(Math.min(1, durationMs / 3000) * 1000) / 1000;
}
