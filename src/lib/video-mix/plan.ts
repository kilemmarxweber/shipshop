/**
 * Mixage musique + vidéo : réglages et commande ffmpeg (fonctions pures,
 * testées dans mix.test.ts). Le travail lui-même tourne dans le worker
 * (worker.server.ts), jamais dans une requête HTTP.
 *
 * Recette :
 * - image recopiée telle quelle (-c:v copy) si possible, sinon réencodée ;
 * - musique : passage choisi (-ss / -t), volume, fondu d'entrée 0,5 s et de
 *   sortie (1,5 s au plus), silence ajouté si le passage est plus court que
 *   la vidéo ;
 * - son d'origine : volume (ou coupé), puis addition des deux pistes
 *   (amix sans normalisation) et limiteur contre la saturation ;
 * - durée = celle de la vidéo, AAC 128 kbit/s 48 kHz stéréo, faststart.
 * Les chemins passés à ffmpeg sont des fichiers locaux, jamais des adresses.
 */
import { createHash } from "crypto";

import { isVideoUrl, videoPosterUrl } from "@/lib/media";

export type MixSettings = {
  /** Début du passage dans la musique (ms). */
  musicStartMs: number;
  /** Volumes en % (0 à 200). */
  musicVolume: number;
  originalVolume: number;
  fadeIn: boolean;
  fadeOut: boolean;
};

export const DEFAULT_MIX: MixSettings = {
  musicStartMs: 0,
  musicVolume: 100,
  originalVolume: 100,
  fadeIn: true,
  fadeOut: true,
};

/** Version de la recette : la changer refait les mixages (empreinte). */
export const MIX_RECIPE_VERSION = 1;

/** Dossier public des versions finales. */
export const MIX_OUTPUT_PREFIX = "videos/mix/";

/** Vrai pour une vidéo déjà mixée (sa musique est dans le fichier). */
export function isMixedVideoUrl(url: string | null | undefined) {
  return /\/videos\/mix\/[^/?#]+\.mp4(?:[?#]|$)/i.test(String(url ?? ""));
}

/**
 * Médias de l'article sans les vignettes des vidéos : à l'envoi, une vidéo
 * arrive avec sa vignette (même nom en .jpg), qui n'est pas une photo.
 */
export function withoutVideoPosters(images: string[]) {
  const posters = new Set(images.filter(isVideoUrl).map(videoPosterUrl));
  return images.filter((url) => !posters.has(url));
}

/** Article « vidéo seulement » (vignettes des vidéos mises à part). */
export function isVideoOnlyMedia(images: string[]) {
  const media = withoutVideoPosters(images);
  return media.length > 0 && media.every(isVideoUrl);
}

function clampInt(value: unknown, min: number, max: number, fallback: number) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

export function normalizeMixSettings(raw: Partial<Record<keyof MixSettings, unknown>> | null | undefined): MixSettings {
  return {
    musicStartMs: clampInt(raw?.musicStartMs, 0, 600_000, DEFAULT_MIX.musicStartMs),
    musicVolume: clampInt(raw?.musicVolume, 0, 200, DEFAULT_MIX.musicVolume),
    originalVolume: clampInt(raw?.originalVolume, 0, 200, DEFAULT_MIX.originalVolume),
    fadeIn: raw?.fadeIn === undefined ? DEFAULT_MIX.fadeIn : raw.fadeIn === true,
    fadeOut: raw?.fadeOut === undefined ? DEFAULT_MIX.fadeOut : raw.fadeOut === true,
  };
}

/** Même vidéo, même son, mêmes réglages = même résultat. */
export function mixFingerprint(input: { originalUrl: string; soundtrackId: string; audioUrl: string; settings: MixSettings }) {
  const s = input.settings;
  return createHash("sha256")
    .update(
      [
        MIX_RECIPE_VERSION,
        input.originalUrl,
        input.soundtrackId,
        input.audioUrl,
        s.musicStartMs,
        s.musicVolume,
        s.originalVolume,
        s.fadeIn ? 1 : 0,
        s.fadeOut ? 1 : 0,
      ].join("|"),
    )
    .digest("hex");
}

const sec = (ms: number) => (Math.max(0, ms) / 1000).toFixed(3);
const gain = (percent: number) => (percent / 100).toFixed(3);

export type MixTiming = {
  /** Durée de la sortie (= vidéo). */
  durationMs: number;
  /** Début du passage réellement utilisé. */
  startMs: number;
  /** Durée de musique jouée (≤ vidéo). */
  musicMs: number;
  fadeInMs: number;
  fadeOutMs: number;
};

/**
 * Passage de musique réellement joué : le début choisi est respecté (au
 * plus 1 s avant la fin du morceau) ; si le passage est plus court que la
 * vidéo, la fin est complétée par du silence.
 */
export function mixTiming(videoMs: number, musicMs: number, settings: MixSettings): MixTiming {
  if (!(videoMs > 0)) throw new Error("Durée de la vidéo inconnue");
  if (!(musicMs > 500)) throw new Error("Musique trop courte");
  const startMs = Math.min(settings.musicStartMs, Math.max(0, musicMs - 1_000));
  const played = Math.min(videoMs, musicMs - startMs);
  return {
    durationMs: videoMs,
    startMs,
    musicMs: played,
    fadeInMs: settings.fadeIn ? Math.min(500, Math.floor(played / 4)) : 0,
    fadeOutMs: settings.fadeOut ? Math.min(1_500, Math.floor(played / 4)) : 0,
  };
}

export type MixCommandInput = {
  videoPath: string;
  musicPath: string;
  outputPath: string;
  videoHasAudio: boolean;
  timing: MixTiming;
  settings: MixSettings;
  /** true : image recopiée ; false : réencodée en H.264. */
  copyVideo: boolean;
};

/** Filtre audio (filter_complex) : musique + son d'origine éventuel. */
export function mixFilter(input: Pick<MixCommandInput, "videoHasAudio" | "timing" | "settings">) {
  const { timing, settings } = input;
  const total = sec(timing.durationMs);
  const music = [
    "aformat=sample_rates=48000:channel_layouts=stereo",
    `volume=${gain(settings.musicVolume)}`,
    timing.fadeInMs ? `afade=t=in:st=0:d=${sec(timing.fadeInMs)}` : null,
    timing.fadeOutMs
      ? `afade=t=out:st=${sec(timing.musicMs - timing.fadeOutMs)}:d=${sec(timing.fadeOutMs)}`
      : null,
    `apad=whole_dur=${total}`,
  ]
    .filter(Boolean)
    .join(",");
  // Limiteur sans remise à niveau automatique (level=false) et sans retard.
  const limiter = "alimiter=limit=0.95:level=false:latency=true";
  const keepOriginal = input.videoHasAudio && settings.originalVolume > 0;
  if (!keepOriginal) {
    return `[1:a]${music},${limiter},atrim=0:${total}[aout]`;
  }
  const original = [
    "aformat=sample_rates=48000:channel_layouts=stereo",
    `volume=${gain(settings.originalVolume)}`,
    `apad=whole_dur=${total}`,
  ].join(",");
  return (
    `[1:a]${music}[mus];[0:a:0]${original}[orig];` +
    `[orig][mus]amix=inputs=2:duration=first:normalize=0,${limiter},atrim=0:${total}[aout]`
  );
}

/** Arguments ffmpeg (sans shell). */
export function mixFfmpegArgs(input: MixCommandInput): string[] {
  const { timing } = input;
  const video = input.copyVideo
    ? ["-c:v", "copy"]
    : ["-c:v", "libx264", "-preset", "veryfast", "-crf", "23", "-pix_fmt", "yuv420p", "-profile:v", "high"];
  return [
    "-y",
    "-i",
    input.videoPath,
    "-ss",
    sec(timing.startMs),
    "-t",
    sec(timing.musicMs),
    "-i",
    input.musicPath,
    "-filter_complex",
    mixFilter(input),
    // V : piste image hors pochette.
    "-map",
    "0:V:0",
    "-map",
    "[aout]",
    ...video,
    "-c:a",
    "aac",
    "-b:a",
    "128k",
    "-ar",
    "48000",
    "-ac",
    "2",
    "-t",
    sec(timing.durationMs),
    "-dn",
    "-sn",
    "-movflags",
    "+faststart",
    input.outputPath,
  ];
}

/** L'image peut être recopiée telle quelle dans un MP4 lisible partout. */
export function canCopyVideo(codec: string | null | undefined) {
  return codec === "h264" || codec === "hevc";
}

/** Attribution gardée avec la vidéo publiée. */
export type MixAttribution = {
  title: string;
  artist: string;
  license: string | null;
  licenseVersion: string | null;
  licenseUrl: string | null;
  sourceUrl: string | null;
  creatorUrl: string | null;
  provider: string | null;
  credit: string | null;
  verification: string;
  verifiedAt: string | null;
};
