/**
 * Traitement d'une vidéo de la file, rangé dans UPLOAD_DIR/videos/<id>/
 * (servi par /uploads/videos/<id>/…) :
 * - courte : 480p.mp4, 720p.mp4, poster.jpg ;
 * - longue : modération d'abord, puis hls/master.m3u8 (360p/480p/720p),
 *   fallback-480p.mp4 (lecteurs sans HLS) et poster.jpg.
 */
import { mkdir, mkdtemp, readdir, readFile, rename, rm, stat } from "fs/promises";
import { tmpdir } from "os";
import path from "path";
import { catalogScanActive, enforceCatalogModeration } from "@/lib/moderation.server";
import { toPublicUploadPath } from "@/lib/upload-url";
import {
  completeVideoAsset,
  failVideoAsset,
  releaseVideoAsset,
  touchVideoAsset,
  videoOutputDirectory,
  type ClaimedVideoAsset,
  type VideoAssetResult,
  type VideoRenditionRecord,
} from "./jobs.server";
import {
  needsFpsFilter,
  planRenditions,
  posterSeekSeconds,
  type PlannedRendition,
} from "./ladder";
import {
  LONG_VIDEO_MAX_MS_WITH_SLACK,
  moderationFrameCount,
  moderationIntervalSeconds,
} from "./limits";
import { probeVideo, type VideoProbe } from "./probe.server";
import {
  FfmpegAbortError,
  hlsArgs,
  moderationFramesArgs,
  mp4Args,
  posterArgs,
  remuxArgs,
  runVideoFfmpeg,
  type FfmpegRunStats,
} from "./transcode.server";

export { videoOutputDirectory };

function publicVideoPath(assetId: string, file: string) {
  return toPublicUploadPath(`videos/${assetId}/${file}`);
}

/** Délai max d'un encodage : large, mais borné (source abîmée qui boucle). */
function encodeTimeoutMs(durationMs: number) {
  return Math.min(90 * 60_000, Math.max(5 * 60_000, durationMs * 20));
}

export type ModerationVerdict = {
  verdict: "ok" | "skipped" | "rejected" | "error";
  error?: string;
  frames?: number;
};

/** Juge des images extraites (remplaçable dans les tests : aucun appel payant). */
export type FrameModerator = (
  frames: Buffer[],
  ownerUserId: string,
) => Promise<ModerationVerdict>;

export const catalogFrameModerator: FrameModerator = async (frames, ownerUserId) => {
  for (const frame of frames) {
    const verdict = await enforceCatalogModeration({
      userId: ownerUserId,
      buffer: frame,
      kind: "image",
      variant: "product",
    });
    if (!verdict.allowed) {
      return verdict.decision === "ERROR"
        ? { verdict: "error", error: verdict.error }
        : { verdict: "rejected", error: verdict.error || "Contenu refusé." };
    }
  }
  return { verdict: "ok" };
};

export type ProcessOptions = {
  signal?: AbortSignal;
  /** Par défaut : Rekognition s'il est configuré, sinon « skipped ». */
  moderator?: FrameModerator;
};

export type ProcessReport = {
  id: string;
  kind: string;
  result: "DONE" | "QUEUED" | "FAILED" | "RELEASED";
  wallMs: number;
  error?: string;
  moderation?: string;
  /** Mesures par encodage (temps réel, processeur, mémoire de ffmpeg). */
  steps: Array<{ label: string } & FfmpegRunStats>;
  sizeKb?: number;
};

class PermanentVideoError extends Error {
  constructor(message: string, readonly moderation?: string) {
    super(message);
  }
}

type Ctx = {
  asset: ClaimedVideoAsset;
  probe: VideoProbe;
  outDir: string;
  steps: ProcessReport["steps"];
  signal?: AbortSignal;
  setProgress: (value: number) => void;
};

async function dirSizeKb(dir: string): Promise<number> {
  let total = 0;
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    total += entry.isDirectory() ? (await dirSizeKb(full)) * 1024 : (await stat(full)).size;
  }
  return Math.ceil(total / 1024);
}

async function makePoster(ctx: Ctx, from: string, durationMs: number) {
  try {
    const stats = await runVideoFfmpeg(
      posterArgs(from, path.join(ctx.outDir, "poster.jpg"), posterSeekSeconds(durationMs)),
      { timeoutMs: 60_000, signal: ctx.signal },
    );
    ctx.steps.push({ label: "poster", ...stats });
    return publicVideoPath(ctx.asset.id, "poster.jpg");
  } catch (error) {
    if (error instanceof FfmpegAbortError) throw error;
    return null;
  }
}

/** Vidéo courte : une version MP4 par palier (480p, 720p). */
async function processShort(ctx: Ctx): Promise<VideoAssetResult> {
  const { asset, probe, outDir } = ctx;
  const trimSeconds = asset.maxDurationMs ? asset.maxDurationMs / 1000 : null;
  const durationMs = Math.min(probe.durationMs, asset.maxDurationMs ?? Number.POSITIVE_INFINITY);
  const plan = planRenditions(probe, "SHORT");
  if (!plan.length) throw new PermanentVideoError("Dimensions vidéo invalides");

  const totalPixels = plan.reduce((sum, r) => sum + r.width * r.height, 0);
  let donePixels = 0;
  const renditions: VideoRenditionRecord[] = [];
  for (const r of plan) {
    const file = `${r.label}.mp4`;
    const part = path.join(outDir, `${r.label}.part.mp4`);
    const weight = (r.width * r.height) / totalPixels;
    const encode = (rendition: PlannedRendition) =>
      runVideoFfmpeg(
        mp4Args({
          input: asset.sourcePath,
          output: part,
          rendition,
          trimSeconds,
          forceFps: needsFpsFilter(probe.fps),
        }),
        {
          timeoutMs: encodeTimeoutMs(durationMs),
          signal: ctx.signal,
          durationMs,
          onProgress: (ratio) => ctx.setProgress((donePixels / totalPixels + ratio * weight) * 95),
        },
      );
    let used = r;
    let stats: FfmpegRunStats;
    try {
      stats = await encode(r);
    } catch (error) {
      // Piste son abîmée : on garde l'image plutôt que tout perdre.
      if (error instanceof FfmpegAbortError || !r.audioKbps) throw error;
      used = { ...r, audioKbps: null };
      stats = await encode(used);
    }
    await rename(part, path.join(outDir, file));
    ctx.steps.push({ label: r.label, ...stats });
    renditions.push({
      label: used.label,
      width: used.width,
      height: used.height,
      videoKbps: used.videoKbps,
      audioKbps: used.audioKbps,
      url: publicVideoPath(asset.id, file),
      sizeKb: Math.ceil((await stat(path.join(outDir, file))).size / 1024),
    });
    donePixels += r.width * r.height;
    ctx.setProgress((donePixels / totalPixels) * 95);
    await touchVideoAsset(asset.id, (donePixels / totalPixels) * 95);
  }

  // Miniature tirée de la meilleure version (déjà tournée et réduite).
  const posterUrl = await makePoster(ctx, path.join(outDir, `${plan[plan.length - 1].label}.mp4`), durationMs);
  const top = renditions[renditions.length - 1];
  return {
    durationMs,
    width: top.width,
    height: top.height,
    hasAudio: renditions.some((r) => r.audioKbps),
    renditions,
    posterUrl,
    sizeKb: renditions.reduce((sum, r) => sum + r.sizeKb, 0),
    moderation: "skipped",
  };
}

/** Modération d'une vidéo longue : une image toutes les 10 s, 30 au plus. */
async function moderate(ctx: Ctx, moderator: FrameModerator | undefined): Promise<ModerationVerdict> {
  const off = (process.env.VIDEO_MODERATION ?? "").trim().toLowerCase() === "off";
  const judge = moderator ?? (catalogScanActive() ? catalogFrameModerator : null);
  if (off || !judge) return { verdict: "skipped" };
  const dir = await mkdtemp(path.join(tmpdir(), "shipshop-vmod-"));
  try {
    const every = moderationIntervalSeconds(ctx.probe.durationMs);
    const max = moderationFrameCount(ctx.probe.durationMs);
    const stats = await runVideoFfmpeg(
      moderationFramesArgs(ctx.asset.sourcePath, path.join(dir, "f_%03d.jpg"), every, max),
      { timeoutMs: encodeTimeoutMs(ctx.probe.durationMs), signal: ctx.signal },
    );
    ctx.steps.push({ label: "moderation-frames", ...stats });
    const files = (await readdir(dir)).filter((f) => f.endsWith(".jpg")).sort();
    const frames = await Promise.all(files.map((f) => readFile(path.join(dir, f))));
    if (!frames.length) return { verdict: "error", error: "Aucune image extraite" };
    return { ...(await judge(frames, ctx.asset.ownerUserId)), frames: frames.length };
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}

/** Vidéo longue : HLS 360p/480p/720p en un passage, MP4 de secours, miniature. */
async function processLong(ctx: Ctx, moderation: string): Promise<VideoAssetResult> {
  const { asset, probe, outDir } = ctx;
  if (probe.durationMs > LONG_VIDEO_MAX_MS_WITH_SLACK) {
    throw new PermanentVideoError("Vidéo trop longue (10 min maximum).");
  }
  const plan = planRenditions(probe, "LONG");
  if (!plan.length) throw new PermanentVideoError("Dimensions vidéo invalides");
  const hlsDir = path.join(outDir, "hls");
  for (const r of plan) await mkdir(path.join(hlsDir, r.label), { recursive: true });

  const stats = await runVideoFfmpeg(
    hlsArgs({ input: asset.sourcePath, outDir: hlsDir, renditions: plan, hasAudio: probe.hasAudio }),
    {
      timeoutMs: encodeTimeoutMs(probe.durationMs),
      signal: ctx.signal,
      durationMs: probe.durationMs,
      onProgress: (ratio) => ctx.setProgress(5 + ratio * 85),
    },
  );
  ctx.steps.push({ label: "hls", ...stats });
  ctx.setProgress(90);
  await touchVideoAsset(asset.id, 90);

  const fallbackRung = plan.find((r) => r.label === "480p") ?? plan[0];
  const fallbackFile = `fallback-${fallbackRung.label}.mp4`;
  const remux = await runVideoFfmpeg(
    remuxArgs(path.join(hlsDir, fallbackRung.label, "index.m3u8"), path.join(outDir, fallbackFile)),
    { timeoutMs: 10 * 60_000, signal: ctx.signal },
  );
  ctx.steps.push({ label: "fallback", ...remux });

  const renditions: VideoRenditionRecord[] = [];
  for (const r of plan) {
    renditions.push({
      label: r.label,
      width: r.width,
      height: r.height,
      videoKbps: r.videoKbps,
      audioKbps: r.audioKbps,
      url: publicVideoPath(asset.id, `hls/${r.label}/index.m3u8`),
      sizeKb: await dirSizeKb(path.join(hlsDir, r.label)),
    });
  }
  const posterUrl = await makePoster(ctx, path.join(outDir, fallbackFile), probe.durationMs);
  const top = renditions[renditions.length - 1];
  return {
    durationMs: probe.durationMs,
    width: top.width,
    height: top.height,
    hasAudio: probe.hasAudio,
    renditions,
    hlsUrl: publicVideoPath(asset.id, "hls/master.m3u8"),
    fallbackUrl: publicVideoPath(asset.id, fallbackFile),
    posterUrl,
    sizeKb: await dirSizeKb(outDir),
    moderation,
  };
}

export async function processVideoAsset(
  asset: ClaimedVideoAsset,
  opts: ProcessOptions = {},
): Promise<ProcessReport> {
  const started = Date.now();
  const steps: ProcessReport["steps"] = [];
  const outDir = videoOutputDirectory(asset.id);
  let progress = 0;
  // Signe de vie même pendant un long encodage.
  const beat = setInterval(() => {
    void touchVideoAsset(asset.id, progress).catch(() => undefined);
  }, 20_000);
  const report = (result: ProcessReport["result"], extra: Partial<ProcessReport> = {}): ProcessReport => ({
    id: asset.id,
    kind: asset.kind,
    result,
    wallMs: Date.now() - started,
    steps,
    ...extra,
  });

  try {
    const source = await stat(asset.sourcePath).catch(() => null);
    if (!source?.isFile()) throw new PermanentVideoError("Source introuvable");
    const probe = await probeVideo(asset.sourcePath);
    if (probe === "unavailable") throw new Error("ffprobe indisponible");
    if (!probe || !probe.width || !probe.height || !probe.durationMs) {
      throw new PermanentVideoError("Vidéo illisible");
    }
    const ctx: Ctx = {
      asset,
      probe,
      outDir,
      steps,
      signal: opts.signal,
      setProgress: (value) => {
        progress = Math.max(progress, Math.round(value));
      },
    };

    let moderation = "skipped";
    if (asset.kind === "LONG") {
      const verdict = await moderate(ctx, opts.moderator);
      if (verdict.verdict === "rejected") {
        throw new PermanentVideoError(verdict.error || "Contenu refusé.", "rejected");
      }
      if (verdict.verdict === "error") throw new Error(verdict.error || "Modération indisponible");
      moderation = verdict.verdict;
      ctx.setProgress(5);
    }

    await rm(outDir, { recursive: true, force: true });
    await mkdir(outDir, { recursive: true });
    const result = asset.kind === "LONG" ? await processLong(ctx, moderation) : await processShort(ctx);
    const saved = await completeVideoAsset(asset.id, result);
    // Pas enregistré : reprise par un autre worker entre-temps (tâche jugée muette).
    return saved
      ? report("DONE", { sizeKb: result.sizeKb, moderation: result.moderation ?? undefined })
      : report("QUEUED");
  } catch (error) {
    await rm(outDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(
      () => undefined,
    );
    if (error instanceof FfmpegAbortError) {
      await releaseVideoAsset(asset.id);
      return report("RELEASED");
    }
    const message = error instanceof Error ? error.message : String(error);
    const permanent = error instanceof PermanentVideoError;
    const result = await failVideoAsset(asset.id, message, {
      permanent,
      moderation: permanent ? error.moderation : undefined,
    });
    return report(result, { error: message, moderation: permanent ? error.moderation : undefined });
  } finally {
    clearInterval(beat);
  }
}
