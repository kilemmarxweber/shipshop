import { spawn } from "child_process";
import path from "path";
import { ffmpegBin, resolveFfmpegBin } from "@/lib/ffmpeg.server";
import type { PlannedRendition } from "./ladder";
import { HLS_SEGMENT_SECONDS, hlsGop } from "./limits";

/** Fils ffmpeg par encodage (2 par défaut : le site reste fluide). */
export function ffmpegThreads() {
  const n = Number(process.env.VIDEO_FFMPEG_THREADS);
  return Number.isFinite(n) && n >= 1 ? Math.min(8, Math.floor(n)) : 2;
}

export type Mp4Job = {
  input: string;
  output: string;
  rendition: PlannedRendition;
  /** Coupe à cette durée (secondes), comme la version publiée. */
  trimSeconds?: number | null;
  /** Force la cadence de sortie (source > 30 i/s ou cadence inconnue). */
  forceFps?: boolean;
};

/**
 * Arguments ffmpeg d'une version MP4 : H.264 + AAC, CRF 23 plafonné,
 * faststart (lecture avant la fin du téléchargement), métadonnées retirées
 * (GPS du téléphone, etc.). La rotation est appliquée par ffmpeg.
 */
export function mp4Args(job: Mp4Job): string[] {
  const r = job.rendition;
  const filters = [`scale=${r.width}:${r.height}:flags=bicubic`];
  if (job.forceFps) filters.push(`fps=${r.fps}`);
  filters.push("format=yuv420p");
  const args = ["-y", "-i", job.input];
  if (job.trimSeconds && job.trimSeconds > 0) {
    args.push("-t", String(job.trimSeconds));
  }
  args.push("-map", "0:v:0");
  if (r.audioKbps) args.push("-map", "0:a:0?");
  args.push(
    "-map_metadata", "-1",
    "-map_chapters", "-1",
    "-sn", "-dn",
    "-vf", filters.join(","),
    "-c:v", "libx264",
    "-preset", "veryfast",
    "-profile:v", r.profile,
    "-crf", "23",
    "-maxrate", `${r.maxrateKbps}k`,
    "-bufsize", `${r.bufsizeKbps}k`,
    "-pix_fmt", "yuv420p",
    "-threads", String(ffmpegThreads()),
  );
  if (r.audioKbps) {
    args.push("-c:a", "aac", "-b:a", `${r.audioKbps}k`, "-ac", "2", "-ar", "48000");
  } else {
    args.push("-an");
  }
  args.push("-movflags", "+faststart", "-f", "mp4", job.output);
  return args;
}

/** Miniature JPEG prise dans une version déjà encodée (bonne taille, bon sens). */
export function posterArgs(input: string, output: string, seekSeconds: number) {
  return [
    "-y",
    "-ss", String(Math.max(0, seekSeconds)),
    "-i", input,
    "-frames:v", "1",
    "-map_metadata", "-1",
    "-q:v", "3",
    "-f", "image2",
    output,
  ];
}

export type HlsJob = {
  input: string;
  /** Dossier hls/ : master.m3u8 + un sous-dossier par qualité. */
  outDir: string;
  renditions: PlannedRendition[];
  hasAudio: boolean;
};

/**
 * HLS en un seul passage : la vidéo est décodée une fois, puis réduite pour
 * chaque qualité. Cadence fixe et image clé toutes les 2 s (sans détection de
 * scène) : les segments de 6 s tombent au même endroit dans toutes les
 * qualités, le lecteur peut changer de qualité sans saut.
 */
export function hlsArgs(job: HlsJob): string[] {
  const n = job.renditions.length;
  const fps = job.renditions[0].fps;
  const gop = hlsGop(fps);
  const graph = [
    `[0:v]fps=${fps},split=${n}${job.renditions.map((_, i) => `[s${i}]`).join("")}`,
    ...job.renditions.map(
      (r, i) => `[s${i}]scale=${r.width}:${r.height}:flags=bicubic,format=yuv420p[v${i}]`,
    ),
  ].join(";");
  const args = ["-y", "-i", job.input, "-filter_complex", graph];
  job.renditions.forEach((_, i) => {
    args.push("-map", `[v${i}]`);
    if (job.hasAudio) args.push("-map", "0:a:0");
  });
  args.push(
    "-map_metadata", "-1",
    "-c:v", "libx264",
    "-preset", "veryfast",
    "-crf", "23",
    "-pix_fmt", "yuv420p",
    "-g", String(gop),
    "-keyint_min", String(gop),
    "-sc_threshold", "0",
    "-threads", String(ffmpegThreads()),
  );
  job.renditions.forEach((r, i) => {
    args.push(
      `-profile:v:${i}`, r.profile,
      `-maxrate:v:${i}`, `${r.maxrateKbps}k`,
      `-bufsize:v:${i}`, `${r.bufsizeKbps}k`,
    );
    if (job.hasAudio && r.audioKbps) args.push(`-b:a:${i}`, `${r.audioKbps}k`);
  });
  if (job.hasAudio) args.push("-c:a", "aac", "-ac", "2", "-ar", "48000");
  // Barres « / » même sous Windows : ffmpeg recopie ce séparateur dans
  // master.m3u8, et un lecteur web ne comprend pas « 480p\index.m3u8 ».
  const dir = job.outDir.split(path.sep).join("/");
  const streamMap = job.renditions
    .map((r, i) => (job.hasAudio ? `v:${i},a:${i},name:${r.label}` : `v:${i},name:${r.label}`))
    .join(" ");
  args.push(
    "-f", "hls",
    "-hls_time", String(HLS_SEGMENT_SECONDS),
    "-hls_playlist_type", "vod",
    "-hls_flags", "independent_segments",
    "-hls_segment_type", "mpegts",
    "-hls_segment_filename", `${dir}/%v/seg_%04d.ts`,
    "-master_pl_name", "master.m3u8",
    "-var_stream_map", streamMap,
    `${dir}/%v/index.m3u8`,
  );
  return args;
}

/** MP4 de secours (lecteurs sans HLS) : simple recopie d'une qualité HLS. */
export function remuxArgs(playlist: string, output: string) {
  return [
    "-y",
    "-i", playlist,
    "-c", "copy",
    "-bsf:a", "aac_adtstoasc",
    "-map_metadata", "-1",
    "-movflags", "+faststart",
    "-f", "mp4",
    output,
  ];
}

/** Images à analyser (modération) : une toutes les `everySeconds`, petites. */
export function moderationFramesArgs(
  input: string,
  outPattern: string,
  everySeconds: number,
  maxFrames: number,
) {
  return [
    "-y",
    "-i", input,
    "-vf", `fps=1/${everySeconds},scale=640:-2`,
    "-frames:v", String(maxFrames),
    "-q:v", "4",
    "-f", "image2",
    outPattern,
  ];
}

export type FfmpegRunStats = {
  /** Temps réel, temps processeur (utilisateur + système) en ms, mémoire max en Ko. */
  wallMs: number;
  cpuMs: number | null;
  maxRssKb: number | null;
};

export type FfmpegRunOptions = {
  timeoutMs: number;
  signal?: AbortSignal;
  /** Durée attendue de la sortie : permet de donner un pourcentage. */
  durationMs?: number | null;
  onProgress?: (ratio: number) => void;
};

export class FfmpegAbortError extends Error {
  constructor() {
    super("ffmpeg arrêté");
    this.name = "FfmpegAbortError";
  }
}

function parseBench(stderr: string) {
  const utime = /bench: utime=([\d.]+)s stime=([\d.]+)s/.exec(stderr);
  const rss = /bench: maxrss=(\d+)\s*KiB/i.exec(stderr);
  return {
    cpuMs: utime ? Math.round((Number(utime[1]) + Number(utime[2])) * 1000) : null,
    maxRssKb: rss ? Number(rss[1]) : null,
  };
}

/**
 * Lance ffmpeg sans shell (tableau d'arguments), avec arrêt possible,
 * délai maximal, avancement (-progress) et mesures (-benchmark).
 */
export async function runVideoFfmpeg(
  args: string[],
  opts: FfmpegRunOptions,
): Promise<FfmpegRunStats> {
  const bin = (await resolveFfmpegBin()) || ffmpegBin();
  const started = Date.now();
  const full = [
    "-hide_banner",
    "-nostdin",
    "-nostats",
    // « info » : nécessaire aux lignes « bench: » (processeur, mémoire).
    "-loglevel", "info",
    "-benchmark",
    "-progress", "pipe:1",
    ...args,
  ];
  return new Promise<FfmpegRunStats>((resolve, reject) => {
    if (opts.signal?.aborted) {
      reject(new FfmpegAbortError());
      return;
    }
    const child = spawn(/*turbopackIgnore: true*/ bin, full, {
      windowsHide: true,
      env: process.env,
    });
    let stderr = "";
    let stdoutRest = "";
    let settled = false;
    let killedWith: Error | null = null;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      opts.signal?.removeEventListener("abort", onAbort);
      fn();
    };
    // On attend la vraie fin du processus : sous Windows, le fichier de
    // sortie reste verrouillé tant que ffmpeg n'est pas sorti.
    const kill = (error: Error) => {
      if (settled || killedWith) return;
      killedWith = error;
      child.kill("SIGKILL");
      setTimeout(() => finish(() => reject(error)), 5_000).unref();
    };
    const onAbort = () => kill(new FfmpegAbortError());
    opts.signal?.addEventListener("abort", onAbort, { once: true });
    const timer = setTimeout(
      () => kill(new Error("ffmpeg : délai dépassé")),
      opts.timeoutMs,
    );

    child.stderr?.on("data", (chunk: Buffer) => {
      // Garde la fin seulement (messages d'erreur + mesures).
      stderr = (stderr + chunk.toString()).slice(-8_000);
    });
    child.stdout?.on("data", (chunk: Buffer) => {
      if (!opts.onProgress || !opts.durationMs) return;
      const lines = (stdoutRest + chunk.toString()).split(/\r?\n/);
      stdoutRest = lines.pop() ?? "";
      for (const line of lines) {
        const m = /^out_time_us=(\d+)/.exec(line);
        if (m) {
          const ratio = Number(m[1]) / 1000 / opts.durationMs;
          if (Number.isFinite(ratio)) opts.onProgress(Math.max(0, Math.min(1, ratio)));
        }
      }
    });
    child.on("error", (error) => finish(() => reject(killedWith ?? error)));
    child.on("close", (code) => {
      const wallMs = Date.now() - started;
      if (killedWith) {
        const error = killedWith;
        finish(() => reject(error));
      } else if (code === 0) {
        finish(() => resolve({ wallMs, ...parseBench(stderr) }));
      } else {
        const message = stderr
          .split(/\r?\n/)
          .filter((l) => l.trim() && !l.startsWith("bench:"))
          .slice(-6)
          .join(" | ");
        finish(() => reject(new Error(message || `ffmpeg a échoué (code ${code})`)));
      }
    });
  });
}
