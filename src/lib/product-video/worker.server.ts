/**
 * Exécution des rendus MP4 (utilisé par scripts/media-worker.mts).
 * Un rendu annulé (modèle changé, nouvelle publication…) est arrêté tout de
 * suite : le processus ffmpeg est tué.
 */
import { mkdtemp, readFile, rm } from "fs/promises";
import { tmpdir } from "os";
import path from "path";
import { prisma } from "@/lib/prisma";
import {
  deleteUploadByPublicUrl,
  findUploadedFilePath,
  relativeUploadPathFromUrl,
  writeUploadBuffer,
} from "@/lib/upload-file.server";
import { extractVideoPosterJpeg } from "@/lib/video-poster.server";
import type { BaseJobSpec, TextJobSpec } from "./jobs.server";
import { renderBase, renderText } from "./render.server";

const MAX_ATTEMPTS = 3;
const DRAFT_RETENTION_MS = 24 * 60 * 60_000;
const STALE_RUNNING_MS = 10 * 60_000;

export type ClaimedJob = {
  id: string;
  kind: "BASE" | "TEXT";
  attempts: number;
  productId: string | null;
  baseJobId: string | null;
  spec: unknown;
};

/**
 * Prend le prochain rendu (SKIP LOCKED : plusieurs workers sans doublon).
 * Les passes TEXT passent d'abord (celles d'un article publié avant celles
 * faites d'avance pendant la saisie). Une passe TEXT attend que sa vidéo de
 * base soit finie (ou échouée : elle la refait). `textOnly` : voie rapide.
 */
export async function claimNextJob(opts: { textOnly?: boolean } = {}): Promise<ClaimedJob | null> {
  const textOnly = opts.textOnly === true;
  const rows = await prisma.$queryRaw<ClaimedJob[]>`
    UPDATE media_job SET status = 'RUNNING', "startedAt" = now(), "updatedAt" = now(),
      attempts = attempts + 1, progress = 0
    WHERE id = (
      SELECT j.id FROM media_job j
      WHERE j.status = 'QUEUED'
        AND (${textOnly}::boolean = false OR j.kind = 'TEXT')
        AND (j.kind = 'BASE' OR j."baseJobId" IS NULL OR NOT EXISTS (
          SELECT 1 FROM media_job b
          WHERE b.id = j."baseJobId" AND b.status IN ('QUEUED', 'RUNNING')))
      ORDER BY (j.kind = 'TEXT' AND j."productId" IS NOT NULL) DESC, (j.kind = 'TEXT') DESC,
        j."createdAt" ASC
      FOR UPDATE SKIP LOCKED
      LIMIT 1)
    RETURNING id, kind, attempts, "productId", "baseJobId", spec`;
  return rows[0] ?? null;
}

async function localFile(url: string | null | undefined) {
  const relative = relativeUploadPathFromUrl(url);
  return relative ? findUploadedFilePath(relative) : null;
}

/** Avancement enregistré au plus toutes les secondes (ou par pas de 3 %). */
function progressWriter(jobId: string) {
  let last = 0;
  let lastAt = 0;
  return (percent: number) => {
    const value = Math.max(0, Math.min(99, Math.round(percent)));
    const now = Date.now();
    if (value < last + 3 && now - lastAt < 1_000) return;
    if (value <= last) return;
    last = value;
    lastAt = now;
    void prisma.mediaJob
      .updateMany({ where: { id: jobId, status: "RUNNING" }, data: { progress: value } })
      .catch(() => undefined);
  };
}

async function renderBaseFile(spec: BaseJobSpec, workDir: string, out: string, signal: AbortSignal, onProgress: (ratio: number) => void) {
  const imagePaths: string[] = [];
  for (const url of spec.images) {
    const file = await localFile(url);
    if (file) imagePaths.push(file);
  }
  if (!imagePaths.length) throw new Error("Photos introuvables");
  const audioPath = spec.audio ? await localFile(spec.audio.url) : null;
  const logoPath = spec.logoUrl ? await localFile(spec.logoUrl) : null;
  // Une photo manquante : la recette garde ses plans sur les photos restantes.
  const montage =
    imagePaths.length === spec.images.length
      ? spec.montage
      : {
          ...spec.montage,
          cuts: spec.montage.cuts.map((cut) => ({ ...cut, image: cut.image % imagePaths.length })),
        };
  return renderBase({
    spec: montage,
    imagePaths,
    audio: audioPath && spec.audio ? { path: audioPath, startMs: spec.audio.startMs } : null,
    logoPath,
    workDir,
    outPath: out,
    signal,
    onProgress,
  });
}

export type JobResult = { outputUrl: string; ms: number };

/** Fabrique la vidéo d'un rendu pris par `claimNextJob`. */
export async function runJob(job: ClaimedJob, signal: AbortSignal): Promise<JobResult> {
  const started = Date.now();
  const workDir = await mkdtemp(path.join(tmpdir(), "shipshop-montage-"));
  const progress = progressWriter(job.id);
  try {
    const out = path.join(workDir, "out.mp4");
    if (job.kind === "BASE") {
      await renderBaseFile(job.spec as BaseJobSpec, workDir, out, signal, (r) => progress(3 + r * 96));
    } else {
      const textSpec = job.spec as TextJobSpec;
      const base = job.baseJobId
        ? await prisma.mediaJob.findUnique({
            where: { id: job.baseJobId },
            select: { status: true, outputUrl: true, spec: true },
          })
        : null;
      if (!base) throw new Error("Vidéo de base introuvable");
      let basePath = base.status === "DONE" ? await localFile(base.outputUrl) : null;
      let share = 0;
      if (!basePath) {
        // Vidéo de base absente (annulée, échouée, effacée) : refaite ici.
        basePath = path.join(workDir, "base.mp4");
        share = 0.7;
        await renderBaseFile(base.spec as BaseJobSpec, workDir, basePath, signal, (r) => progress(r * 70));
      }
      await renderText({
        spec: textSpec.montage,
        basePath,
        credit: textSpec.credit,
        workDir,
        outPath: out,
        signal,
        onProgress: (r) => progress(share * 100 + r * (100 - share * 100)),
      });
    }
    const buffer = await readFile(out);
    const saved = await writeUploadBuffer(`videos/montage/${job.id}.mp4`, buffer);
    let posterUrl: string | null = null;
    if (job.kind === "TEXT") {
      const poster = await extractVideoPosterJpeg(buffer).catch(() => null);
      if (poster) posterUrl = (await writeUploadBuffer(`videos/montage/${job.id}.jpg`, poster)).url;
    }
    // Annulé pendant l'écriture : on n'écrase rien, le fichier est effacé.
    const done = await prisma.mediaJob.updateMany({
      where: { id: job.id, status: "RUNNING" },
      data: { status: "DONE", progress: 100, outputUrl: saved.url, posterUrl, doneAt: new Date(), error: null },
    });
    if (!done.count) {
      await deleteUploadByPublicUrl(saved.url);
      if (posterUrl) await deleteUploadByPublicUrl(posterUrl);
      throw new Error("Rendu annulé");
    }
    if (job.kind === "TEXT") {
      // Article relu à la fin : une passe faite d'avance (brouillon) peut
      // avoir été rattachée à l'article pendant le rendu.
      const owner = await prisma.mediaJob.findUnique({ where: { id: job.id }, select: { productId: true } });
      if (owner?.productId) {
        await prisma.product
          .updateMany({
            where: { id: owner.productId },
            data: { montageVideoUrl: saved.url, montageStatus: "READY" },
          })
          .catch(() => undefined);
      }
    }
    return { outputUrl: saved.url, ms: Date.now() - started };
  } finally {
    await rm(workDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

/** Échec : nouvelle tentative (3 au plus), sauf si le rendu a été annulé. */
export async function failJob(job: ClaimedJob, error: unknown) {
  const message = (error instanceof Error ? error.message : String(error)).slice(0, 500);
  const retry = job.attempts < MAX_ATTEMPTS;
  const updated = await prisma.mediaJob.updateMany({
    where: { id: job.id, status: "RUNNING" },
    data: { status: retry ? "QUEUED" : "FAILED", error: message },
  });
  if (updated.count && !retry && job.kind === "TEXT") {
    const owner = await prisma.mediaJob.findUnique({ where: { id: job.id }, select: { productId: true } });
    if (owner?.productId) {
      await prisma.product
        .updateMany({ where: { id: owner.productId }, data: { montageStatus: "FAILED" } })
        .catch(() => undefined);
    }
  }
  return { retry: retry && updated.count > 0 };
}

export async function jobStatus(id: string) {
  const row = await prisma.mediaJob.findUnique({ where: { id }, select: { status: true } });
  return row?.status ?? null;
}

async function dropJobs(rows: { id: string; outputUrl: string | null; posterUrl: string | null }[]) {
  for (const row of rows) {
    if (row.outputUrl) await deleteUploadByPublicUrl(row.outputUrl);
    if (row.posterUrl) await deleteUploadByPublicUrl(row.posterUrl);
  }
  if (rows.length) {
    await prisma.mediaJob.deleteMany({ where: { id: { in: rows.map((row) => row.id) } } });
  }
  return rows.length;
}

/**
 * Ménage :
 * - rendus de brouillons jamais publiés, plus de 24 h, fichiers compris ;
 * - rendus annulés ou échoués de plus de 24 h ;
 * - anciennes vidéos d'un article remplacées par une plus récente ;
 * - articles supprimés ;
 * - rendus bloqués « en cours » (worker arrêté) : remis dans la file.
 */
export async function purgeMediaJobs() {
  const select = { id: true, outputUrl: true, posterUrl: true } as const;
  const old = new Date(Date.now() - DRAFT_RETENTION_MS);
  let purged = await dropJobs(
    await prisma.mediaJob.findMany({
      where: {
        createdAt: { lt: old },
        OR: [{ productId: null }, { status: { in: ["CANCELLED", "FAILED"] } }],
      },
      select,
      take: 500,
    }),
  );

  const orphans = await prisma.$queryRaw<{ id: string; outputUrl: string | null; posterUrl: string | null }[]>`
    SELECT j.id, j."outputUrl", j."posterUrl" FROM media_job j
    WHERE j."productId" IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM product p WHERE p.id = j."productId")
    LIMIT 500`;
  purged += await dropJobs(orphans);

  // Vidéos remplacées : on garde la dernière finie de chaque passe par article.
  const replaced = await prisma.$queryRaw<{ id: string; outputUrl: string | null; posterUrl: string | null }[]>`
    SELECT j.id, j."outputUrl", j."posterUrl" FROM media_job j
    WHERE j.status = 'DONE' AND j."productId" IS NOT NULL
      AND j."updatedAt" < now() - interval '1 hour'
      AND EXISTS (
        SELECT 1 FROM media_job n
        WHERE n."productId" = j."productId" AND n.kind = j.kind
          AND n.status = 'DONE' AND n."doneAt" > j."doneAt")
    LIMIT 500`;
  purged += await dropJobs(replaced);

  const requeued = await prisma.mediaJob.updateMany({
    where: { status: "RUNNING", startedAt: { lt: new Date(Date.now() - STALE_RUNNING_MS) } },
    data: { status: "QUEUED" },
  });
  return { purged, requeued: requeued.count };
}
