/**
 * File des versions vidéo : table video_asset (pas media_job, qui est la file
 * du montage et dont le worker prendrait nos tâches).
 *
 * - une ligne par vidéo envoyée, indexée par son URL d'origine (jamais modifiée) ;
 * - empreinte = sha256 de la source + réglages : même vidéo → même travail,
 *   fait une seule fois ;
 * - prise d'une tâche avec SKIP LOCKED (plusieurs workers sans doublon) ;
 * - updatedAt sert de signe de vie : une tâche muette depuis 10 min repart ;
 * - 3 essais au plus ;
 * - la source est gardée 30 jours hors du dossier public, puis effacée.
 */
import { createHash, randomUUID } from "crypto";
import { createReadStream } from "fs";
import { copyFile, mkdir, open, rename, rm, stat, writeFile } from "fs/promises";
import path from "path";
import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { getUploadDirectory, listUploadDirectories } from "@/lib/upload-file.server";
import { VIDEO_SETTINGS_VERSION } from "./flag";
import type { VideoKind } from "./ladder";
import {
  LONG_VIDEO_MAX_BYTES,
  LONG_VIDEO_MAX_MS_WITH_SLACK,
  VIDEO_CHUNK_BYTES,
  VIDEO_UPLOAD_ABANDON_MS,
  VIDEO_UPLOADS_PER_USER,
} from "./limits";
import { checkVideoFile, sniffVideoContainer } from "./probe.server";

export const WINDOWS_VIDEO_SOURCE_DIRECTORY = "C:\\chipshop-video-src";
export const LINUX_VIDEO_SOURCE_DIRECTORY = "/var/www/chipshop-video-src";
export const VIDEO_MAX_ATTEMPTS = 3;
export const VIDEO_STALE_MS = 10 * 60_000;
export const VIDEO_SOURCE_KEEP_DAYS = 30;

function isInside(parent: string, child: string) {
  const rel = path.relative(parent, child);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

/**
 * Dossier privé des sources. Jamais dans un dossier public : tout ce qui
 * s'y trouve serait servi par /uploads.
 */
export function videoSourceDirectory(): string {
  const configured = (process.env.VIDEO_SOURCE_DIR ?? "").trim();
  const dir = path.resolve(
    /*turbopackIgnore: true*/ configured ||
      (process.platform === "win32"
        ? WINDOWS_VIDEO_SOURCE_DIRECTORY
        : LINUX_VIDEO_SOURCE_DIRECTORY),
  );
  for (const pub of listUploadDirectories()) {
    if (isInside(pub, dir) || isInside(dir, pub)) {
      throw new Error("VIDEO_SOURCE_DIR ne doit pas être dans le dossier des uploads");
    }
  }
  return dir;
}

/** Chemin de source sûr (dans le dossier privé) avant de l'effacer. */
function isOwnSourcePath(file: string | null | undefined) {
  if (!file) return false;
  try {
    return isInside(videoSourceDirectory(), path.resolve(file));
  } catch {
    return false;
  }
}

export async function sha256File(file: string): Promise<string> {
  const hash = createHash("sha256");
  await new Promise<void>((resolve, reject) => {
    createReadStream(file)
      .on("data", (chunk) => hash.update(chunk))
      .on("error", reject)
      .on("end", () => resolve());
  });
  return hash.digest("hex");
}

export function videoFingerprint(
  sourceSha256: string,
  kind: VideoKind,
  maxDurationMs: number | null | undefined,
) {
  return createHash("sha256")
    .update(`${sourceSha256}|${kind}|${maxDurationMs ?? 0}|v${VIDEO_SETTINGS_VERSION}`)
    .digest("hex");
}

/** Champs copiés d'une vidéo déjà traitée vers une copie identique. */
const OUTPUT_FIELDS = {
  durationMs: true,
  width: true,
  height: true,
  hasAudio: true,
  renditions: true,
  hlsUrl: true,
  fallbackUrl: true,
  posterUrl: true,
  sizeKb: true,
  moderation: true,
} as const;

function safeExt(ext: string) {
  const clean = ext.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 5);
  return clean || "bin";
}

export type EnqueueVideoInput = {
  ownerUserId: string;
  originalUrl: string;
  kind: VideoKind;
  /** Contenu, ou fichier déjà sur le disque (déplacé si move). */
  source: Buffer | { path: string; move?: boolean };
  ext: string;
  maxDurationMs?: number | null;
  productId?: string | null;
};

export type EnqueueVideoResult = {
  id: string;
  status: string;
  /** Vidéo identique déjà traitée : rien à refaire. */
  reused: boolean;
};

export async function enqueueVideoAsset(
  input: EnqueueVideoInput,
): Promise<EnqueueVideoResult> {
  const existing = await prisma.videoAsset.findUnique({
    where: { originalUrl: input.originalUrl },
    select: { id: true, status: true },
  });
  if (existing) return { ...existing, reused: true };

  const dir = videoSourceDirectory();
  await mkdir(dir, { recursive: true });
  const sourcePath = path.join(
    /*turbopackIgnore: true*/ dir,
    `${randomUUID()}.${safeExt(input.ext)}`,
  );
  if (Buffer.isBuffer(input.source)) {
    await writeFile(sourcePath, input.source);
  } else if (input.source.move) {
    await rename(input.source.path, sourcePath).catch(async () => {
      await copyFile((input.source as { path: string }).path, sourcePath);
      await rm((input.source as { path: string }).path, { force: true });
    });
  } else {
    await copyFile(input.source.path, sourcePath);
  }

  try {
    const fingerprint = videoFingerprint(
      await sha256File(sourcePath),
      input.kind,
      input.maxDurationMs,
    );
    const done = await prisma.videoAsset.findFirst({
      where: { fingerprint, status: "DONE" },
      orderBy: { readyAt: "asc" },
      select: OUTPUT_FIELDS,
    });
    if (done) {
      // Même vidéo déjà traitée : on réutilise ses fichiers.
      await rm(sourcePath, { force: true });
      const row = await prisma.videoAsset.create({
        data: {
          ...done,
          renditions: done.renditions ?? [],
          ownerUserId: input.ownerUserId,
          originalUrl: input.originalUrl,
          kind: input.kind,
          status: "DONE",
          fingerprint,
          productId: input.productId ?? null,
          maxDurationMs: input.maxDurationMs ?? null,
          progress: 100,
          readyAt: new Date(),
          sourcePurgedAt: new Date(),
        },
        select: { id: true, status: true },
      });
      return { ...row, reused: true };
    }
    const row = await prisma.videoAsset.create({
      data: {
        ownerUserId: input.ownerUserId,
        originalUrl: input.originalUrl,
        kind: input.kind,
        status: "QUEUED",
        fingerprint,
        sourcePath,
        productId: input.productId ?? null,
        maxDurationMs: input.maxDurationMs ?? null,
      },
      select: { id: true, status: true },
    });
    return { ...row, reused: false };
  } catch (error) {
    await rm(sourcePath, { force: true });
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      // Même URL enregistrée en parallèle.
      const row = await prisma.videoAsset.findUnique({
        where: { originalUrl: input.originalUrl },
        select: { id: true, status: true },
      });
      if (row) return { ...row, reused: true };
    }
    throw error;
  }
}

export type ClaimedVideoAsset = {
  id: string;
  kind: VideoKind;
  sourcePath: string;
  attempts: number;
  fingerprint: string;
  maxDurationMs: number | null;
  ownerUserId: string;
};

/**
 * Prend la prochaine vidéo (les courtes d'abord : quelqu'un vient de publier).
 * Une copie identique d'une vidéo en cours attend la fin de celle-ci.
 */
export async function claimNextVideoAsset(): Promise<ClaimedVideoAsset | null> {
  const rows = await prisma.$queryRaw<ClaimedVideoAsset[]>`
    UPDATE video_asset SET status = 'RUNNING', "startedAt" = now(),
      "updatedAt" = now(), attempts = attempts + 1, progress = 0
    WHERE id = (
      SELECT a.id FROM video_asset a
      WHERE a.status = 'QUEUED' AND a."sourcePath" IS NOT NULL
        AND NOT EXISTS (
          SELECT 1 FROM video_asset b
          WHERE b.fingerprint = a.fingerprint AND b.status = 'RUNNING')
      ORDER BY (a.kind = 'SHORT') DESC, a."createdAt" ASC
      FOR UPDATE SKIP LOCKED
      LIMIT 1)
    RETURNING id, kind, "sourcePath", attempts, fingerprint, "maxDurationMs",
      "ownerUserId"`;
  return rows[0] ?? null;
}

/** Signe de vie + avancement (0–99). */
export async function touchVideoAsset(id: string, progress: number) {
  await prisma.videoAsset.updateMany({
    where: { id, status: "RUNNING" },
    data: { progress: Math.max(0, Math.min(99, Math.round(progress))) },
  });
}

export type VideoRenditionRecord = {
  label: string;
  width: number;
  height: number;
  videoKbps: number;
  audioKbps: number | null;
  url: string;
  sizeKb: number;
};

export type VideoAssetResult = {
  durationMs: number;
  width: number;
  height: number;
  hasAudio: boolean;
  renditions: VideoRenditionRecord[];
  hlsUrl?: string | null;
  fallbackUrl?: string | null;
  posterUrl?: string | null;
  sizeKb: number;
  moderation?: string | null;
};

/** Fin du traitement ; les copies identiques en attente reçoivent les mêmes fichiers. */
export async function completeVideoAsset(id: string, result: VideoAssetResult) {
  const data = {
    status: "DONE",
    progress: 100,
    error: null,
    readyAt: new Date(),
    durationMs: result.durationMs,
    width: result.width,
    height: result.height,
    hasAudio: result.hasAudio,
    renditions: result.renditions as unknown as Prisma.InputJsonValue,
    hlsUrl: result.hlsUrl ?? null,
    fallbackUrl: result.fallbackUrl ?? null,
    posterUrl: result.posterUrl ?? null,
    sizeKb: result.sizeKb,
    moderation: result.moderation ?? null,
  };
  const updated = await prisma.videoAsset.updateMany({
    where: { id, status: "RUNNING" },
    data,
  });
  if (!updated.count) return false;
  const asset = await prisma.videoAsset.findUnique({
    where: { id },
    select: { fingerprint: true },
  });
  if (asset) {
    await prisma.videoAsset.updateMany({
      where: { fingerprint: asset.fingerprint, status: "QUEUED", id: { not: id } },
      data,
    });
  }
  return true;
}

/**
 * Échec : nouvel essai plus tard, ou abandon (3 essais, ou erreur sans
 * remède comme une source illisible).
 */
export async function failVideoAsset(
  id: string,
  message: string,
  opts: { permanent?: boolean; moderation?: string } = {},
) {
  const error = message.slice(0, 500);
  if (opts.permanent) {
    await prisma.videoAsset.updateMany({
      where: { id, status: "RUNNING" },
      data: { status: "FAILED", error, ...(opts.moderation ? { moderation: opts.moderation } : {}) },
    });
    return "FAILED" as const;
  }
  const failed = await prisma.videoAsset.updateMany({
    where: { id, status: "RUNNING", attempts: { gte: VIDEO_MAX_ATTEMPTS } },
    data: { status: "FAILED", error },
  });
  if (failed.count) return "FAILED" as const;
  await prisma.videoAsset.updateMany({
    where: { id, status: "RUNNING" },
    data: { status: "QUEUED", error },
  });
  return "QUEUED" as const;
}

/** Arrêt du worker : la vidéo repart sans compter l'essai. */
export async function releaseVideoAsset(id: string) {
  await prisma.$executeRaw`
    UPDATE video_asset SET status = 'QUEUED', attempts = GREATEST(0, attempts - 1),
      progress = 0, "updatedAt" = now()
    WHERE id = ${id} AND status = 'RUNNING'`;
}

/** Tâches muettes (worker arrêté net) : elles repartent, ou échouent au 3e essai. */
export async function requeueStaleVideoAssets(staleMs = VIDEO_STALE_MS) {
  const before = new Date(Date.now() - staleMs);
  return prisma.$executeRaw`
    UPDATE video_asset SET
      status = CASE WHEN attempts >= ${VIDEO_MAX_ATTEMPTS} THEN 'FAILED' ELSE 'QUEUED' END,
      error = 'Traitement interrompu', "updatedAt" = now()
    WHERE status = 'RUNNING' AND "updatedAt" < ${before}`;
}

/** Efface les sources de plus de 30 jours (vidéos finies ou abandonnées). */
export async function purgeVideoSources(keepDays = VIDEO_SOURCE_KEEP_DAYS) {
  const before = new Date(Date.now() - keepDays * 86_400_000);
  const rows = await prisma.videoAsset.findMany({
    where: {
      status: { in: ["DONE", "FAILED"] },
      sourcePath: { not: null },
      createdAt: { lt: before },
    },
    select: { id: true, sourcePath: true },
    take: 200,
  });
  let purged = 0;
  for (const row of rows) {
    if (isOwnSourcePath(row.sourcePath)) {
      await rm(row.sourcePath as string, { force: true }).catch(() => undefined);
    }
    await prisma.videoAsset.update({
      where: { id: row.id },
      data: { sourcePath: null, sourcePurgedAt: new Date() },
    });
    purged += 1;
  }
  return purged;
}

/** Dossier public des versions d'une vidéo (servi par /uploads/videos/<id>/). */
export function videoOutputDirectory(assetId: string) {
  return path.join(getUploadDirectory(), "videos", assetId);
}

// ---------------------------------------------------------------------------
// Vidéos longues : envoi par morceaux de 8 Mo, repris là où il s'est arrêté.

export type VideoUploadView = {
  id: string;
  status: string;
  productId: string | null;
  uploadBytes: number;
  receivedBytes: number;
  chunkBytes: number;
  progress: number;
  error: string | null;
  durationMs: number | null;
  hlsUrl: string | null;
  fallbackUrl: string | null;
  posterUrl: string | null;
};

export type VideoUploadFailure = {
  ok: false;
  status: 400 | 403 | 404 | 409 | 413 | 429;
  error: string;
  receivedBytes?: number;
};

const VIEW_SELECT = {
  id: true,
  status: true,
  productId: true,
  uploadBytes: true,
  receivedBytes: true,
  progress: true,
  error: true,
  durationMs: true,
  hlsUrl: true,
  fallbackUrl: true,
  posterUrl: true,
} as const;

type ViewRow = Prisma.VideoAssetGetPayload<{ select: typeof VIEW_SELECT }>;

function toView(row: ViewRow): VideoUploadView {
  return {
    ...row,
    uploadBytes: row.uploadBytes ?? 0,
    chunkBytes: VIDEO_CHUNK_BYTES,
  };
}

const ACTIVE_LONG = ["UPLOADING", "QUEUED", "RUNNING", "DONE"];

/** Ouvre un envoi (ou reprend celui déjà ouvert pour le même fichier). */
export async function createVideoUpload(input: {
  ownerUserId: string;
  productId: string;
  uploadBytes: number;
}): Promise<{ ok: true; upload: VideoUploadView; resumed: boolean } | VideoUploadFailure> {
  const size = input.uploadBytes;
  if (!Number.isInteger(size) || size <= 0) {
    return { ok: false, status: 400, error: "Taille de fichier invalide." };
  }
  if (size > LONG_VIDEO_MAX_BYTES) {
    return { ok: false, status: 413, error: "Vidéo trop lourde (1 Go maximum)." };
  }
  const current = await prisma.videoAsset.findFirst({
    where: { productId: input.productId, kind: "LONG", status: { in: ACTIVE_LONG } },
    orderBy: { createdAt: "desc" },
    select: { ...VIEW_SELECT, ownerUserId: true },
  });
  if (current) {
    if (
      current.status === "UPLOADING" &&
      current.ownerUserId === input.ownerUserId &&
      current.uploadBytes === size
    ) {
      return { ok: true, upload: toView(current), resumed: true };
    }
    return {
      ok: false,
      status: 409,
      error: "Cet article a déjà une vidéo longue. Retire-la d'abord.",
    };
  }
  const open = await prisma.videoAsset.count({
    where: { ownerUserId: input.ownerUserId, status: "UPLOADING" },
  });
  if (open >= VIDEO_UPLOADS_PER_USER) {
    return {
      ok: false,
      status: 429,
      error: "Trop d'envois en cours. Termine ou annule les autres.",
    };
  }
  const dir = videoSourceDirectory();
  await mkdir(dir, { recursive: true });
  const key = randomUUID();
  const sourcePath = path.join(/*turbopackIgnore: true*/ dir, `${key}.part`);
  await writeFile(sourcePath, Buffer.alloc(0));
  const row = await prisma.videoAsset.create({
    data: {
      ownerUserId: input.ownerUserId,
      originalUrl: `long:${key}`,
      kind: "LONG",
      status: "UPLOADING",
      fingerprint: `upload:${key}`,
      sourcePath,
      productId: input.productId,
      uploadBytes: size,
    },
    select: VIEW_SELECT,
  });
  return { ok: true, upload: toView(row), resumed: false };
}

type OwnedRow = {
  id: string;
  kind: string;
  status: string;
  ownerUserId: string;
  sourcePath: string | null;
  uploadBytes: number | null;
  receivedBytes: number;
};

function ownership(row: OwnedRow | null, userId: string): VideoUploadFailure | null {
  if (!row || row.kind !== "LONG") {
    return { ok: false, status: 404, error: "Envoi introuvable." };
  }
  if (row.ownerUserId !== userId) {
    return { ok: false, status: 403, error: "Accès refusé." };
  }
  return null;
}

const OWNED_SELECT = {
  id: true,
  kind: true,
  status: true,
  ownerUserId: true,
  sourcePath: true,
  uploadBytes: true,
  receivedBytes: true,
} as const;

/**
 * Ajoute un morceau à sa place exacte. Verrou par envoi : deux morceaux
 * envoyés en même temps ne s'écrasent jamais.
 */
export async function appendVideoChunk(
  id: string,
  userId: string,
  offset: number,
  bytes: Buffer,
): Promise<{ ok: true; receivedBytes: number } | VideoUploadFailure> {
  return prisma.$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${id}))`;
      const row = await tx.videoAsset.findUnique({ where: { id }, select: OWNED_SELECT });
      const denied = ownership(row, userId);
      if (denied || !row) return denied as VideoUploadFailure;
      if (row.status !== "UPLOADING") {
        return { ok: false as const, status: 409 as const, error: "Envoi déjà terminé.", receivedBytes: row.receivedBytes };
      }
      if (!Number.isInteger(offset) || offset !== row.receivedBytes) {
        return { ok: false as const, status: 409 as const, error: "Morceau hors de place.", receivedBytes: row.receivedBytes };
      }
      if (!bytes.length || bytes.length > VIDEO_CHUNK_BYTES) {
        return { ok: false as const, status: 413 as const, error: "Morceau trop gros (8 Mo maximum)." };
      }
      if (offset + bytes.length > (row.uploadBytes ?? 0)) {
        return { ok: false as const, status: 413 as const, error: "Le fichier dépasse la taille annoncée." };
      }
      if (!row.sourcePath || !isOwnSourcePath(row.sourcePath)) {
        return { ok: false as const, status: 409 as const, error: "Envoi introuvable." };
      }
      const fh = await open(row.sourcePath, offset === 0 ? "w" : "r+");
      try {
        await fh.write(bytes, 0, bytes.length, offset);
      } finally {
        await fh.close();
      }
      const receivedBytes = offset + bytes.length;
      await tx.videoAsset.update({ where: { id }, data: { receivedBytes } });
      return { ok: true as const, receivedBytes };
    },
    { maxWait: 10_000, timeout: 60_000 },
  );
}

const CONTAINER_EXT: Record<string, string> = {
  mp4: "mp4",
  webm: "webm",
  avi: "avi",
  "mpeg-ts": "ts",
  "mpeg-ps": "mpg",
};

/**
 * Fin de l'envoi : vérification réelle du fichier (signature, pistes,
 * 10 min max), puis mise en file. Rappeler cette fonction ne refait rien.
 */
export async function completeVideoUpload(
  id: string,
  userId: string,
): Promise<{ ok: true; upload: VideoUploadView } | VideoUploadFailure> {
  return prisma.$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${id}))`;
      const row = await tx.videoAsset.findUnique({ where: { id }, select: OWNED_SELECT });
      const denied = ownership(row, userId);
      if (denied || !row) return denied as VideoUploadFailure;
      const view = async () =>
        toView(await tx.videoAsset.findUniqueOrThrow({ where: { id }, select: VIEW_SELECT }));
      if (row.status !== "UPLOADING") {
        if (row.status === "FAILED") {
          return { ok: false as const, status: 409 as const, error: "Cet envoi a échoué. Recommence." };
        }
        return { ok: true as const, upload: await view() };
      }
      const size = row.sourcePath ? (await stat(row.sourcePath).catch(() => null))?.size : null;
      if (row.receivedBytes !== row.uploadBytes || size !== row.uploadBytes || !row.sourcePath) {
        return { ok: false as const, status: 409 as const, error: "Envoi incomplet.", receivedBytes: row.receivedBytes };
      }
      const fh = await open(row.sourcePath, "r");
      const head = Buffer.alloc(512);
      try {
        await fh.read(head, 0, head.length, 0);
      } finally {
        await fh.close();
      }
      const container = sniffVideoContainer(head);
      const check = await checkVideoFile(row.sourcePath, head, {
        maxDurationMs: LONG_VIDEO_MAX_MS_WITH_SLACK,
      });
      if (!check.ok || !container) {
        const error = check.ok ? "Ce fichier n'est pas une vidéo valide (MP4, MOV ou WebM)." : check.error;
        await rm(row.sourcePath, { force: true });
        await tx.videoAsset.update({
          where: { id },
          data: { status: "FAILED", error, sourcePath: null, sourcePurgedAt: new Date() },
        });
        return { ok: false as const, status: 400 as const, error };
      }
      const finalPath = row.sourcePath.replace(/\.part$/, `.${CONTAINER_EXT[container]}`);
      await rename(row.sourcePath, finalPath);
      const fingerprint = videoFingerprint(await sha256File(finalPath), "LONG", null);
      const probe = check.probe;
      const done = await tx.videoAsset.findFirst({
        where: { fingerprint, status: "DONE" },
        orderBy: { readyAt: "asc" },
        select: OUTPUT_FIELDS,
      });
      if (done) {
        await rm(finalPath, { force: true });
        await tx.videoAsset.update({
          where: { id },
          data: {
            ...done,
            renditions: done.renditions ?? [],
            status: "DONE",
            fingerprint,
            progress: 100,
            readyAt: new Date(),
            sourcePath: null,
            sourcePurgedAt: new Date(),
          },
        });
        return { ok: true as const, upload: await view() };
      }
      await tx.videoAsset.update({
        where: { id },
        data: {
          status: "QUEUED",
          fingerprint,
          sourcePath: finalPath,
          durationMs: probe?.durationMs ?? null,
          width: probe?.width ?? null,
          height: probe?.height ?? null,
          hasAudio: probe?.hasAudio ?? true,
        },
      });
      return { ok: true as const, upload: await view() };
    },
    { maxWait: 10_000, timeout: 5 * 60_000 },
  );
}

/** État d'un envoi (reprise, attente du traitement). */
export async function getVideoUpload(
  id: string,
  userId: string,
): Promise<{ ok: true; upload: VideoUploadView } | VideoUploadFailure> {
  const row = await prisma.videoAsset.findUnique({
    where: { id },
    select: { ...VIEW_SELECT, kind: true, ownerUserId: true, sourcePath: true, uploadBytes: true },
  });
  const denied = ownership(row, userId);
  if (denied || !row) return denied as VideoUploadFailure;
  return { ok: true, upload: toView(row) };
}

/**
 * Retire une vidéo (annulation d'un envoi ou vidéo d'un article). Les
 * fichiers partagés avec une copie identique sont gardés.
 */
export async function deleteVideoAsset(id: string) {
  const row = await prisma.videoAsset.findUnique({
    where: { id },
    select: { id: true, sourcePath: true },
  });
  if (!row) return false;
  if (isOwnSourcePath(row.sourcePath)) {
    await rm(row.sourcePath as string, { force: true }).catch(() => undefined);
  }
  const marker = `/videos/${id}/`;
  const shared = await prisma.videoAsset.count({
    where: {
      id: { not: id },
      OR: [{ posterUrl: { contains: marker } }, { hlsUrl: { contains: marker } }],
    },
  });
  if (!shared) {
    await rm(videoOutputDirectory(id), {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 200,
    }).catch(() => undefined);
  }
  await prisma.videoAsset.delete({ where: { id } });
  return true;
}

/** Envois abandonnés (24 h sans nouveau morceau) : fichier et ligne effacés. */
export async function purgeAbandonedVideoUploads(abandonMs = VIDEO_UPLOAD_ABANDON_MS) {
  const rows = await prisma.videoAsset.findMany({
    where: { status: "UPLOADING", updatedAt: { lt: new Date(Date.now() - abandonMs) } },
    select: { id: true },
    take: 200,
  });
  for (const row of rows) await deleteVideoAsset(row.id);
  return rows.length;
}
