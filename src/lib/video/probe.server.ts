/**
 * Vérification des vidéos reçues : signature réelle du fichier (pas
 * l'extension ni le type annoncé par le téléphone), puis lecture des pistes
 * avec ffprobe (codec, durée, dimensions, rotation, son).
 */
import { spawn } from "child_process";
import { constants as fsConstants } from "fs";
import { access, mkdtemp, rm, writeFile } from "fs/promises";
import { tmpdir } from "os";
import path from "path";
import { resolveFfmpegBin } from "@/lib/ffmpeg.server";

export type VideoContainer = "mp4" | "webm" | "avi" | "mpeg-ts" | "mpeg-ps";

/** Conteneur reconnu à ses premiers octets, ou null (fichier non vidéo). */
export function sniffVideoContainer(head: Uint8Array): VideoContainer | null {
  if (head.length < 12) return null;
  const ascii = (from: number, to: number) =>
    String.fromCharCode(...head.subarray(from, to));
  // ISO BMFF (MP4, MOV, M4V, 3GP) : « ftyp » ; vieux QuickTime : autre boîte en tête.
  if (["ftyp", "moov", "mdat", "wide", "free", "skip"].includes(ascii(4, 8))) {
    return "mp4";
  }
  if (head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3) {
    return "webm";
  }
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "AVI ") return "avi";
  if (head[0] === 0 && head[1] === 0 && head[2] === 1 && head[3] === 0xba) {
    return "mpeg-ps";
  }
  if (head[0] === 0x47 && head.length > 188 && head[188] === 0x47) {
    return "mpeg-ts";
  }
  return null;
}

export type VideoProbe = {
  durationMs: number;
  /** Dimensions affichées (rotation du téléphone déjà appliquée). */
  width: number;
  height: number;
  rotation: 0 | 90 | 180 | 270;
  codec: string;
  fps: number | null;
  hasAudio: boolean;
  format: string;
};

/** Codecs vidéo acceptés (téléphones récents et anciens). */
export const ACCEPTED_VIDEO_CODECS = new Set([
  "h264",
  "hevc",
  "vp8",
  "vp9",
  "av1",
  "mpeg4",
  "h263",
  "mpeg1video",
  "mpeg2video",
  "mjpeg",
  "prores",
  "theora",
  "vc1",
  "wmv3",
]);
export const VIDEO_MAX_EDGE = 8192;
export const VIDEO_MIN_MS = 300;

async function exists(file: string) {
  try {
    await access(file, fsConstants.F_OK);
    return true;
  } catch {
    return false;
  }
}

let ffprobeBin: string | null | undefined;

/** ffprobe : FFPROBE_PATH, sinon à côté de ffmpeg, sinon dans le PATH. */
async function resolveFfprobeBin(): Promise<string | null> {
  if (ffprobeBin !== undefined) return ffprobeBin;
  const fromEnv = process.env.FFPROBE_PATH?.trim();
  if (fromEnv && (await exists(fromEnv))) return (ffprobeBin = fromEnv);
  const ffmpeg = await resolveFfmpegBin();
  if (ffmpeg && /ffmpeg(\.exe)?$/i.test(ffmpeg)) {
    const sibling = ffmpeg.replace(/ffmpeg(\.exe)?$/i, (_m, exe = "") => `ffprobe${exe}`);
    if (sibling !== ffmpeg && (path.isAbsolute(sibling) ? await exists(sibling) : true)) {
      return (ffprobeBin = sibling);
    }
  }
  return (ffprobeBin = ffmpeg ? "ffprobe" : null);
}

type RawStream = {
  codec_type?: string;
  codec_name?: string;
  width?: number;
  height?: number;
  duration?: string;
  r_frame_rate?: string;
  avg_frame_rate?: string;
  tags?: Record<string, string>;
  disposition?: Record<string, number>;
  side_data_list?: { rotation?: number }[];
};

function frameRate(value?: string) {
  if (!value) return null;
  const [n, d] = value.split("/").map(Number);
  const fps = d ? n / d : n;
  return Number.isFinite(fps) && fps > 0 && fps < 1000 ? Math.round(fps * 100) / 100 : null;
}

function rotationOf(stream: RawStream): VideoProbe["rotation"] {
  const raw =
    Number(stream.tags?.rotate ?? NaN) ||
    Number(stream.side_data_list?.find((s) => s.rotation != null)?.rotation ?? 0);
  const r = (((Math.round(raw / 90) * 90) % 360) + 360) % 360;
  return (r === 90 || r === 180 || r === 270 ? r : 0) as VideoProbe["rotation"];
}

/** Lecture des pistes. null : fichier illisible ; "unavailable" : pas de ffprobe. */
export async function probeVideo(
  filePath: string,
  timeoutMs = 20_000,
): Promise<VideoProbe | null | "unavailable"> {
  const bin = await resolveFfprobeBin();
  if (!bin) return "unavailable";
  const out = await new Promise<string | null | "unavailable">((resolve) => {
    const child = spawn(
      /*turbopackIgnore: true*/ bin,
      ["-v", "error", "-print_format", "json", "-show_format", "-show_streams", filePath],
      { windowsHide: true, env: process.env },
    );
    let stdout = "";
    child.stdout?.on("data", (chunk: Buffer) => {
      stdout += chunk.toString();
    });
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      resolve(null);
    }, timeoutMs);
    child.on("error", () => {
      clearTimeout(timer);
      resolve("unavailable");
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve(code === 0 ? stdout : null);
    });
  });
  if (out === "unavailable" || out === null) return out;
  try {
    const json = JSON.parse(out) as {
      streams?: RawStream[];
      format?: { duration?: string; format_name?: string };
    };
    const streams = json.streams ?? [];
    const video = streams.find(
      (s) => s.codec_type === "video" && !s.disposition?.attached_pic,
    );
    if (!video?.codec_name || !video.width || !video.height) return null;
    const seconds = Number(json.format?.duration ?? video.duration ?? NaN);
    const rotation = rotationOf(video);
    const turned = rotation === 90 || rotation === 270;
    return {
      durationMs: Number.isFinite(seconds) ? Math.round(seconds * 1000) : 0,
      width: turned ? video.height : video.width,
      height: turned ? video.width : video.height,
      rotation,
      codec: video.codec_name,
      fps: frameRate(video.avg_frame_rate) ?? frameRate(video.r_frame_rate),
      hasAudio: streams.some((s) => s.codec_type === "audio"),
      format: json.format?.format_name ?? "",
    };
  } catch {
    return null;
  }
}

export type VideoCheck =
  | { ok: true; probe: VideoProbe | null }
  | { ok: false; error: string };

/** Signature + pistes. `probe: null` : ffprobe absent (repli historique). */
export async function checkVideoFile(
  filePath: string,
  head: Uint8Array,
  opts: { maxDurationMs?: number } = {},
): Promise<VideoCheck> {
  if (!sniffVideoContainer(head)) {
    return { ok: false, error: "Ce fichier n'est pas une vidéo valide (MP4, MOV ou WebM)." };
  }
  const probe = await probeVideo(filePath);
  if (probe === "unavailable") return { ok: true, probe: null };
  if (!probe) return { ok: false, error: "Vidéo illisible ou incomplète. Réessaie l'envoi." };
  if (!ACCEPTED_VIDEO_CODECS.has(probe.codec)) {
    return { ok: false, error: "Format vidéo non pris en charge. Envoie une vidéo MP4." };
  }
  if (Math.max(probe.width, probe.height) > VIDEO_MAX_EDGE) {
    return { ok: false, error: "Vidéo trop grande (8K maximum)." };
  }
  if (probe.durationMs < VIDEO_MIN_MS) {
    return { ok: false, error: "Vidéo trop courte." };
  }
  if (opts.maxDurationMs && probe.durationMs > opts.maxDurationMs + 500) {
    const minutes = Math.round(opts.maxDurationMs / 60_000);
    return { ok: false, error: `Vidéo trop longue (${minutes} min maximum).` };
  }
  return { ok: true, probe };
}

/** Même vérification pour un fichier reçu en mémoire (route /api/upload). */
export async function checkVideoBuffer(
  buffer: Buffer,
  opts: { maxDurationMs?: number } = {},
): Promise<VideoCheck> {
  if (!sniffVideoContainer(buffer.subarray(0, 512))) {
    return { ok: false, error: "Ce fichier n'est pas une vidéo valide (MP4, MOV ou WebM)." };
  }
  const dir = await mkdtemp(path.join(tmpdir(), "shipshop-probe-"));
  const file = path.join(dir, "in.bin");
  try {
    await writeFile(file, buffer);
    return await checkVideoFile(file, buffer.subarray(0, 512), opts);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
