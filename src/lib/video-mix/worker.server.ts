/**
 * Worker de mixage musique + vidéo (appelé par scripts/media-worker.mts).
 *
 * 1. prend un mixage en attente (SKIP LOCKED : plusieurs workers sans doublon) ;
 * 2. ffmpeg (image recopiée, sinon réencodée) dans un dossier temporaire ;
 * 3. vérifie la sortie avec ffprobe (image + son présents, durée ±0,2 s) ;
 * 4. enregistre /uploads/videos/mix/<id>.mp4, puis remplace la vidéo dans
 *    l'article seulement si l'article attend toujours ce mixage (même
 *    vidéo d'origine, même son) ;
 * 5. envoie la version finale à l'encodage habituel (qualités 480p/720p)
 *    si VIDEO_PIPELINE n'est pas « off » (brouillon : à la publication).
 * La vidéo d'origine n'est jamais touchée.
 */
import { mkdtemp, readFile, rm } from "fs/promises";
import { tmpdir } from "os";
import path from "path";

import { probeDurationMs } from "@/lib/ffmpeg.server";
import { videoPosterUrl } from "@/lib/media";
import { prisma } from "@/lib/prisma";
import { isUsableTrack } from "@/lib/sounds/library.server";
import {
  deleteUploadByPublicUrl,
  findUploadedFilePath,
  relativeUploadPathFromUrl,
  writeUploadBuffer,
} from "@/lib/upload-file.server";
import { deleteVideoAsset } from "@/lib/video/jobs.server";
import { probeVideo } from "@/lib/video/probe.server";
import { FfmpegAbortError, runVideoFfmpeg } from "@/lib/video/transcode.server";
import { extractVideoPosterJpeg } from "@/lib/video-poster.server";
import {
  attributionOf,
  queueMixRenditions,
  showVideo,
  soundtrackMixSelect,
} from "@/lib/video-mix/jobs.server";
import {
  canCopyVideo,
  isMixedVideoUrl,
  MIX_OUTPUT_PREFIX,
  mixFfmpegArgs,
  mixTiming,
  normalizeMixSettings,
} from "@/lib/video-mix/plan";

export const MIX_MAX_ATTEMPTS = 3;
const MIX_TIMEOUT_MS = 4 * 60_000;
const STALE_RUNNING_MS = 10 * 60_000;
/** Écart de durée toléré entre la vidéo d'origine et la version finale. */
export const MIX_DURATION_TOLERANCE_MS = 200;

export type ClaimedMix = {
  id: string;
  userId: string;
  productId: string | null;
  originalUrl: string;
  soundtrackId: string;
  musicStartMs: number;
  musicVolume: number;
  originalVolume: number;
  fadeIn: boolean;
  fadeOut: boolean;
  attempts: number;
};

/** Erreur définitive : pas de nouvel essai. */
class MixRefused extends Error {}

/** Prochain mixage : ceux d'un article publié avant ceux faits d'avance (brouillon). */
export async function claimNextMix(): Promise<ClaimedMix | null> {
  const rows = await prisma.$queryRaw<ClaimedMix[]>`
    UPDATE video_mix SET status = 'RUNNING', "updatedAt" = now(), attempts = attempts + 1, progress = 0
    WHERE id = (
      SELECT id FROM video_mix WHERE status = 'QUEUED'
      ORDER BY ("productId" IS NOT NULL) DESC, "createdAt" ASC
      FOR UPDATE SKIP LOCKED
      LIMIT 1)
    RETURNING id, "userId", "productId", "originalUrl", "soundtrackId", "musicStartMs",
      "musicVolume", "originalVolume", "fadeIn", "fadeOut", attempts`;
  return rows[0] ?? null;
}

export async function mixStatus(id: string) {
  const row = await prisma.videoMix.findUnique({ where: { id }, select: { status: true } });
  return row?.status ?? null;
}

async function localFile(url: string, what: string) {
  const rel = relativeUploadPathFromUrl(url);
  const file = rel ? await findUploadedFilePath(rel) : null;
  if (!file) throw new MixRefused(`${what} introuvable sur le serveur`);
  return file;
}

/**
 * Vignette .jpg de la version finale : copie de celle de la vidéo d'origine
 * (l'image ne change pas au mixage), sinon tirée de la version finale.
 */
async function writeMixPoster(mix: ClaimedMix, finalVideo: Buffer) {
  const rel = relativeUploadPathFromUrl(videoPosterUrl(mix.originalUrl));
  const existing = rel ? await findUploadedFilePath(rel) : null;
  const jpeg = existing ? await readFile(existing) : await extractVideoPosterJpeg(finalVideo);
  if (!jpeg?.length) return null;
  const saved = await writeUploadBuffer(`${MIX_OUTPUT_PREFIX}${mix.id}.jpg`, jpeg);
  return saved.url;
}

/** Contrôle de la version finale avant de la publier. */
export async function checkMixOutput(file: string, expectedMs: number) {
  const probe = await probeVideo(file);
  if (probe === "unavailable") throw new Error("ffprobe indisponible");
  if (!probe) throw new Error("Version finale illisible");
  if (!probe.hasAudio) throw new Error("Version finale sans son");
  if (Math.abs(probe.durationMs - expectedMs) > MIX_DURATION_TOLERANCE_MS) {
    throw new Error(`Durée finale ${probe.durationMs} ms au lieu de ${expectedMs} ms`);
  }
  return probe;
}

export async function runMix(mix: ClaimedMix, signal: AbortSignal) {
  const started = Date.now();
  const soundtrack = await prisma.soundtrack.findUnique({
    where: { id: mix.soundtrackId },
    select: soundtrackMixSelect,
  });
  if (!soundtrack || !isUsableTrack(soundtrack)) {
    await prisma.videoMix.updateMany({ where: { id: mix.id, status: "RUNNING" }, data: { status: "CANCELLED", error: "son retiré" } });
    return { ms: Date.now() - started, outputUrl: null };
  }
  if (isMixedVideoUrl(mix.originalUrl)) throw new MixRefused("La source est déjà une vidéo mixée");
  const videoPath = await localFile(mix.originalUrl, "Vidéo d'origine");
  const musicPath = await localFile(soundtrack.audioUrl, "Musique");

  const probe = await probeVideo(videoPath);
  if (probe === "unavailable") throw new Error("ffprobe indisponible");
  if (!probe || !probe.durationMs) throw new MixRefused("Vidéo d'origine illisible");
  const musicMs = (await probeDurationMs(musicPath)) ?? soundtrack.durationMs;
  const settings = normalizeMixSettings(mix);
  const timing = mixTiming(probe.durationMs, musicMs, settings);

  const dir = await mkdtemp(path.join(tmpdir(), "shipshop-mix-"));
  const outputPath = path.join(dir, "mix.mp4");
  let outputUrl: string | null = null;
  let posterUrl: string | null = null;
  try {
    const onProgress = (ratio: number) => {
      void prisma.videoMix
        .updateMany({ where: { id: mix.id, status: "RUNNING" }, data: { progress: Math.round(ratio * 95) } })
        .catch(() => undefined);
    };
    const render = (copyVideo: boolean) =>
      runVideoFfmpeg(
        mixFfmpegArgs({
          videoPath,
          musicPath,
          outputPath,
          videoHasAudio: probe.hasAudio,
          timing,
          settings,
          copyVideo,
        }),
        { timeoutMs: MIX_TIMEOUT_MS, signal, durationMs: timing.durationMs, onProgress },
      ).then(() => checkMixOutput(outputPath, timing.durationMs));

    // Image recopiée d'abord (rapide, sans perte) ; réencodée si la copie
    // échoue ou donne une durée fausse.
    let copied = canCopyVideo(probe.codec);
    try {
      await render(copied);
    } catch (error) {
      if (!copied || error instanceof FfmpegAbortError || signal.aborted) throw error;
      copied = false;
      await rm(outputPath, { force: true });
      await render(false);
    }

    const buffer = await readFile(outputPath);
    const saved = await writeUploadBuffer(`${MIX_OUTPUT_PREFIX}${mix.id}.mp4`, buffer);
    outputUrl = saved.url;
    // Vignette de la version finale (même image que l'origine) : elle
    // remplace celle de la vidéo d'origine dans l'article.
    posterUrl = await writeMixPoster(mix, buffer).catch((error) => {
      console.error("[video-mix] vignette non créée", error);
      return null;
    });

    // L'article attend-il toujours ce mixage ? (son, vidéo, mixage non annulé)
    // Ligne verrouillée et article relu ici : un mixage de brouillon peut
    // avoir été rattaché à l'article (publication) pendant le rendu.
    const applied = await prisma.$transaction(async (tx) => {
      const [current] = await tx.$queryRaw<{ status: string; productId: string | null }[]>`
        SELECT status, "productId" FROM video_mix WHERE id = ${mix.id} FOR UPDATE`;
      if (current?.status !== "RUNNING") return false;
      const productId = current.productId;
      if (productId) {
        const [product] = await tx.$queryRaw<{ images: string[]; soundtrackId: string | null }[]>`
          SELECT images, "soundtrackId" FROM product WHERE id = ${productId} FOR UPDATE`;
        if (!product || product.soundtrackId !== mix.soundtrackId) return false;
        const previous = await tx.videoMix.findMany({
          where: { productId, originalUrl: mix.originalUrl, outputUrl: { not: null } },
          select: { outputUrl: true },
        });
        const shown = new Set([mix.originalUrl, ...previous.map((p) => p.outputUrl!)]);
        const index = product.images.findIndex((url) => shown.has(url));
        if (index < 0) return false;
        const images = [...product.images];
        if (posterUrl) showVideo(images, index, saved.url);
        else images[index] = saved.url;
        await tx.product.update({ where: { id: productId }, data: { images } });
        await tx.videoMix.updateMany({
          where: { productId, originalUrl: mix.originalUrl, status: "DONE", id: { not: mix.id } },
          data: { status: "REVERTED" },
        });
      }
      await tx.videoMix.update({
        where: { id: mix.id },
        data: {
          status: "DONE",
          outputUrl: saved.url,
          progress: 100,
          error: copied ? null : "image réencodée",
          // Crédit relu au moment du mixage (licence à jour).
          attribution: attributionOf(soundtrack),
        },
      });
      return { productId };
    });
    if (!applied) {
      await prisma.videoMix.updateMany({ where: { id: mix.id, status: "RUNNING" }, data: { status: "CANCELLED" } });
      await deleteUploadByPublicUrl(saved.url);
      if (posterUrl) await deleteUploadByPublicUrl(posterUrl);
      return { ms: Date.now() - started, outputUrl: null };
    }

    // Encodage habituel (qualités) : jamais bloquant pour la publication.
    // Brouillon pas encore publié : fait à la reprise (rien de perdu si
    // l'article n'est jamais publié).
    if (applied.productId) {
      await queueMixRenditions({ userId: mix.userId, outputUrl: saved.url, productId: applied.productId });
    }
    return { ms: Date.now() - started, outputUrl: saved.url, sizeKb: Math.round(buffer.length / 1024) };
  } catch (error) {
    if (outputUrl) await deleteUploadByPublicUrl(outputUrl).catch(() => undefined);
    if (posterUrl) await deleteUploadByPublicUrl(posterUrl).catch(() => undefined);
    throw error;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export async function failMix(mix: ClaimedMix, error: unknown) {
  const message = (error instanceof Error ? error.message : String(error)).slice(0, 500);
  const retry = !(error instanceof MixRefused) && mix.attempts < MIX_MAX_ATTEMPTS;
  const updated = await prisma.videoMix.updateMany({
    where: { id: mix.id, status: "RUNNING" },
    data: { status: retry ? "QUEUED" : "FAILED", error: message },
  });
  // Échec définitif : l'article garde sa vidéo d'origine et la musique
  // séparée (comme avant) ; rien à défaire.
  return { retry: retry && updated.count > 0 };
}

/**
 * Ménage : versions finales annulées ou remplacées depuis plus de 24 h,
 * ou faites d'avance pour un brouillon jamais publié, et plus affichées
 * dans aucun article (l'origine n'est jamais supprimée) ;
 * mixages bloqués « en cours » remis en file.
 */
export async function purgeVideoMixes() {
  const old = new Date(Date.now() - 24 * 3_600_000);
  const rows = await prisma.videoMix.findMany({
    where: {
      outputUrl: { not: null },
      updatedAt: { lt: old },
      OR: [
        { status: { in: ["REVERTED", "CANCELLED", "FAILED"] } },
        // Mixage d'avance d'un brouillon jamais publié.
        { status: "DONE", productId: null },
      ],
    },
    select: { id: true, outputUrl: true, status: true, productId: true },
    take: 200,
  });
  let purged = 0;
  for (const row of rows) {
    const used = await prisma.product.count({ where: { images: { has: row.outputUrl! } } });
    if (used) continue;
    await deleteUploadByPublicUrl(row.outputUrl);
    await deleteUploadByPublicUrl(videoPosterUrl(row.outputUrl!)).catch(() => undefined);
    const assets = await prisma.videoAsset.findMany({ where: { originalUrl: row.outputUrl! }, select: { id: true } });
    for (const asset of assets) await deleteVideoAsset(asset.id).catch(() => undefined);
    await prisma.videoMix.update({
      where: { id: row.id },
      data: { outputUrl: null, ...(row.status === "DONE" && !row.productId ? { status: "CANCELLED" } : {}) },
    });
    purged += 1;
  }
  const requeued = await prisma.videoMix.updateMany({
    where: { status: "RUNNING", updatedAt: { lt: new Date(Date.now() - STALE_RUNNING_MS) } },
    data: { status: "QUEUED" },
  });
  return { purged, requeued: requeued.count };
}
