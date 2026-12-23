/**
 * File des rendus MP4 (table media_job), côté site et API.
 *
 * - Au premier « Suivant » du studio : `requestBaseRender` lance la vidéo de
 *   base (photos, mouvements, son) rattachée au brouillon (`draftKey`).
 *   Même empreinte (modèle, photos, son, durée) = même vidéo, rien n'est
 *   refait. Empreinte différente (modèle changé…) : l'ancien rendu est
 *   annulé (le worker arrête ffmpeg tout de suite) et un nouveau démarre.
 * - Pendant la saisie du titre et du prix : `requestTextRender` lance
 *   d'avance la passe des textes du brouillon.
 * - À la publication : `attachMontageToProduct` reprend ce rendu (fini ou
 *   en cours), rattache l'article et reprend la passe des textes faite
 *   d'avance si les textes n'ont pas changé (sinon, il en lance une).
 *
 * Le rendu lui-même tourne dans scripts/media-worker.mts, réveillé par
 * Postgres NOTIFY sur le canal `media_job`.
 */
import { createHash } from "crypto";
import type { Prisma } from "@/generated/prisma/client";
import { prisma, withDbRetry } from "@/lib/prisma";
import { creditLine } from "@/lib/sounds/license";
import { relativeUploadPathFromUrl } from "@/lib/upload-file.server";
import { buildMontage, type MontageSpec } from "./build";

export const MEDIA_JOB_CHANNEL = "media_job";
export const MAX_MONTAGE_IMAGES = 12;
const ACTIVE = ["QUEUED", "RUNNING", "DONE"];
const RUNNING = ["QUEUED", "RUNNING"];

export type MediaJobStatus = "QUEUED" | "RUNNING" | "DONE" | "FAILED" | "CANCELLED";

export type BaseJobSpec = {
  v: 1;
  montage: MontageSpec;
  /** Adresses publiques des photos (fichiers envoyés chez nous). */
  images: string[];
  audio: { url: string; startMs: number } | null;
  logoUrl: string | null;
};

export type TextJobSpec = { v: 1; montage: MontageSpec; credit: string | null };

/** Ce que l'app envoie pour décrire la vidéo. */
export type MontageRequest = {
  templateId?: string | null;
  durationMs?: number | null;
  images: string[];
  soundtrackId?: string | null;
  soundStartMs?: number | null;
  shopId?: string | null;
};

/** Infos de l'article pour les textes (titre, prix…), connues à la publication. */
export type MontageTexts = {
  title?: string | null;
  priceLabel?: string | null;
  promoPercent?: number | null;
  shopName?: string | null;
};

export class MontageError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}

const isLocal = (url: string | null | undefined): url is string =>
  Boolean(url && relativeUploadPathFromUrl(url));

export function isDraftKey(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{8,64}$/.test(value);
}

/** Lit la demande et reconstruit la recette côté serveur (rien n'est cru tel quel). */
async function resolveRequest(req: MontageRequest, texts: MontageTexts = {}) {
  const images = (Array.isArray(req.images) ? req.images : [])
    .filter((url): url is string => typeof url === "string")
    .slice(0, MAX_MONTAGE_IMAGES);
  if (!images.length) throw new MontageError("Ajoute au moins une photo.");
  if (!images.every(isLocal)) {
    throw new MontageError("Photo pas encore envoyée : réessaie dans un instant.");
  }

  let sound: {
    id: string;
    title: string;
    artist: string;
    audioUrl: string;
    durationMs: number;
    bpm: number | null;
    license: string | null;
  } | null = null;
  if (req.soundtrackId) {
    const row = await withDbRetry(() =>
      prisma.soundtrack.findUnique({
        where: { id: String(req.soundtrackId) },
        select: {
          id: true,
          title: true,
          artist: true,
          audioUrl: true,
          durationMs: true,
          bpm: true,
          license: true,
          isActive: true,
        },
      }),
    );
    if (row?.isActive && isLocal(row.audioUrl)) sound = row;
  }
  const startMs = sound
    ? Math.max(0, Math.min(Math.round(Number(req.soundStartMs) || 0), Math.max(0, sound.durationMs - 6_000)))
    : 0;

  let logoUrl: string | null = null;
  if (req.shopId) {
    const shop = await withDbRetry(() =>
      prisma.shop.findUnique({ where: { id: String(req.shopId) }, select: { logoUrl: true } }),
    );
    logoUrl = isLocal(shop?.logoUrl) ? shop!.logoUrl! : null;
  }

  const durationMs = Number(req.durationMs);
  const montage = buildMontage({
    templateId: req.templateId,
    imageCount: images.length,
    durationMs: Number.isFinite(durationMs) && durationMs > 0 ? durationMs : null,
    bpm: sound?.bpm ?? null,
    trackMs: sound ? sound.durationMs - startMs : null,
    title: texts.title,
    priceLabel: texts.priceLabel,
    promoPercent: texts.promoPercent,
    shopName: texts.shopName,
  });
  const spec: BaseJobSpec = {
    v: 1,
    montage: { ...montage, texts: [] },
    images,
    audio: sound ? { url: sound.audioUrl, startMs } : null,
    logoUrl,
  };
  const fingerprint = createHash("sha1")
    .update(
      JSON.stringify([
        // Cadrage des photos (v2 : en hauteur = plein écran) : une vidéo
        // faite avant le changement est refaite à la prochaine modification.
        "cadrage-v3",
        montage.templateId,
        montage.durationMs,
        images,
        sound?.id ?? null,
        startMs,
        logoUrl,
      ]),
    )
    .digest("hex");
  return {
    spec,
    montage,
    fingerprint,
    credit: sound ? creditLine(sound) : null,
  };
}

export async function notifyMediaWorker(payload: string) {
  try {
    await prisma.$executeRaw`SELECT pg_notify(${MEDIA_JOB_CHANNEL}, ${payload})`;
  } catch {
    // Le worker relit la file toutes les 5 s : le réveil n'est qu'un raccourci.
  }
}

/** Annule des rendus (par défaut : en attente, en cours ou finis). */
async function cancelJobs(where: Prisma.MediaJobWhereInput, statuses: string[] = ACTIVE) {
  const rows = await prisma.mediaJob.findMany({
    where: { ...where, status: { in: statuses } },
    select: { id: true },
  });
  if (!rows.length) return;
  await prisma.mediaJob.updateMany({
    where: { id: { in: rows.map((row) => row.id) }, status: { in: statuses } },
    data: { status: "CANCELLED" },
  });
  for (const row of rows) await notifyMediaWorker(`cancel:${row.id}`);
}

export type MediaJobView = {
  id: string;
  status: MediaJobStatus;
  progress: number;
  outputUrl: string | null;
  posterUrl: string | null;
  error: string | null;
};

const viewSelect = {
  id: true,
  status: true,
  progress: true,
  outputUrl: true,
  posterUrl: true,
  error: true,
} as const;

function toView(row: {
  id: string;
  status: string;
  progress: number;
  outputUrl: string | null;
  posterUrl: string | null;
  error: string | null;
}): MediaJobView {
  return {
    id: row.id,
    status: row.status as MediaJobStatus,
    progress: row.status === "DONE" ? 100 : row.progress,
    outputUrl: row.status === "DONE" ? row.outputUrl : null,
    posterUrl: row.status === "DONE" ? row.posterUrl : null,
    error: row.status === "FAILED" ? row.error : null,
  };
}

/** Empreinte d'une passe des textes : vidéo de base + textes + crédit. */
function textFingerprint(baseFingerprint: string, montage: MontageSpec, credit: string | null) {
  return createHash("sha1")
    .update(`${baseFingerprint}:${JSON.stringify(montage.texts)}:${credit}`)
    .digest("hex");
}

/**
 * Vidéo de base du brouillon : gardée si même empreinte, sinon l'ancienne
 * est annulée (avec ses passes des textes d'avance) et une nouvelle démarre.
 */
async function draftBase(userId: string, draftKey: string, spec: BaseJobSpec, fingerprint: string) {
  const current = await prisma.mediaJob.findFirst({
    where: { userId, draftKey, kind: "BASE", fingerprint, status: { in: ACTIVE } },
    select: viewSelect,
    orderBy: { createdAt: "desc" },
  });
  if (current) return current;
  await cancelJobs({ userId, draftKey, kind: "BASE" });
  await cancelJobs({ userId, draftKey, kind: "TEXT", productId: null });
  const job = await prisma.mediaJob.create({
    data: {
      kind: "BASE",
      userId,
      draftKey,
      fingerprint,
      spec: spec as unknown as Prisma.InputJsonValue,
    },
    select: viewSelect,
  });
  await notifyMediaWorker(`new:${job.id}`);
  return job;
}

/**
 * Premier « Suivant » : démarre (ou garde) la vidéo de base du brouillon.
 * Un seul rendu actif par brouillon.
 */
export async function requestBaseRender(userId: string, draftKey: string, req: MontageRequest) {
  if (!isDraftKey(draftKey)) throw new MontageError("Brouillon invalide.");
  const { spec, fingerprint } = await resolveRequest(req);
  return toView(await draftBase(userId, draftKey, spec, fingerprint));
}

/**
 * Pendant la saisie du titre et du prix : la passe des textes du brouillon
 * démarre d'avance (après la vidéo de base). À la publication, la même
 * passe (mêmes textes, recalculés par le serveur) est reprise telle quelle :
 * la vidéo est souvent déjà prête. Textes changés : l'ancienne est annulée.
 */
export async function requestTextRender(
  userId: string,
  draftKey: string,
  req: MontageRequest,
  texts: MontageTexts,
) {
  if (!isDraftKey(draftKey)) throw new MontageError("Brouillon invalide.");
  const { spec, montage, fingerprint, credit } = await resolveRequest(req, texts);
  const base = await draftBase(userId, draftKey, spec, fingerprint);
  const textFp = textFingerprint(fingerprint, montage, credit);
  const current = await prisma.mediaJob.findFirst({
    where: {
      userId,
      draftKey,
      kind: "TEXT",
      productId: null,
      baseJobId: base.id,
      fingerprint: textFp,
      status: { in: ACTIVE },
    },
    select: viewSelect,
    orderBy: { createdAt: "desc" },
  });
  if (current) return toView(current);
  await cancelJobs({ userId, draftKey, kind: "TEXT", productId: null });
  const textSpec: TextJobSpec = { v: 1, montage, credit };
  const job = await prisma.mediaJob.create({
    data: {
      kind: "TEXT",
      userId,
      draftKey,
      baseJobId: base.id,
      fingerprint: textFp,
      spec: textSpec as unknown as Prisma.InputJsonValue,
    },
    select: viewSelect,
  });
  await notifyMediaWorker(`new:${job.id}`);
  return toView(job);
}

/**
 * Publication : rattache à l'article la passe des textes faite d'avance
 * (mêmes textes, même vidéo de base), finie ou en cours.
 */
async function adoptDraftText(input: {
  userId: string;
  draftKey: string;
  baseJobId: string;
  fingerprint: string;
  productId: string;
}) {
  const early = await prisma.mediaJob.findFirst({
    where: {
      userId: input.userId,
      draftKey: input.draftKey,
      kind: "TEXT",
      productId: null,
      baseJobId: input.baseJobId,
      fingerprint: input.fingerprint,
      status: { in: ACTIVE },
    },
    select: { id: true },
    orderBy: { createdAt: "desc" },
  });
  if (!early) return null;
  const adopted = await prisma.mediaJob.updateMany({
    where: { id: early.id, productId: null, status: { in: ACTIVE } },
    data: { productId: input.productId },
  });
  if (!adopted.count) return null;
  // Relu après le rattachement : si le worker a fini entre-temps, l'état
  // DONE est vu ici (et sinon, le worker relit l'article à la fin).
  const row = await prisma.mediaJob.findUnique({ where: { id: early.id }, select: viewSelect });
  return row ? toView(row) : null;
}

export async function getMediaJob(userId: string, id: string) {
  const row = await prisma.mediaJob.findFirst({ where: { id, userId }, select: viewSelect });
  return row ? toView(row) : null;
}

/**
 * Attente longue : rend la main dès que l'état ou l'avancement change
 * (d'au moins 3 points), ou au bout de `waitMs`.
 */
export async function waitMediaJob(
  userId: string,
  id: string,
  opts: { waitMs: number; status?: string | null; progress?: number | null },
) {
  const deadline = Date.now() + Math.min(25_000, Math.max(0, opts.waitMs));
  for (;;) {
    const job = await getMediaJob(userId, id);
    if (!job) return null;
    const terminal = job.status === "DONE" || job.status === "FAILED" || job.status === "CANCELLED";
    const changed =
      (opts.status && opts.status !== job.status) ||
      (opts.progress != null && job.progress >= opts.progress + 3);
    if (terminal || changed || !opts.status || Date.now() >= deadline) return job;
    await new Promise((resolve) => setTimeout(resolve, 700));
  }
}

export async function cancelMediaJob(userId: string, id: string) {
  const job = await prisma.mediaJob.findFirst({ where: { id, userId }, select: { id: true } });
  if (!job) return false;
  // Avec ses passes des textes faites d'avance (brouillon) : sans elles, le
  // worker referait la vidéo de base pour rien.
  await cancelJobs({ OR: [{ id: job.id }, { baseJobId: job.id, productId: null }] }, RUNNING);
  return true;
}

/**
 * Publication (ou modification) d'un article avec une vidéo : reprend la
 * vidéo de base du brouillon si l'empreinte est la même, sinon en lance une
 * nouvelle, puis ajoute la passe des textes. Renvoie la recette complète
 * (avec textes) à enregistrer sur l'article.
 */
export async function attachMontageToProduct(input: {
  userId: string;
  productId: string;
  draftKey?: string | null;
  request: MontageRequest;
  texts: MontageTexts;
}) {
  const { spec, montage, fingerprint, credit } = await resolveRequest(input.request, input.texts);
  const draftKey = isDraftKey(input.draftKey) ? input.draftKey : null;
  let base = await prisma.mediaJob.findFirst({
    where: {
      kind: "BASE",
      fingerprint,
      status: { in: ACTIVE },
      OR: [
        { productId: input.productId },
        ...(draftKey ? [{ userId: input.userId, draftKey }] : []),
      ],
    },
    select: { id: true, status: true },
    orderBy: { createdAt: "desc" },
  });
  if (base) {
    await prisma.mediaJob.update({ where: { id: base.id }, data: { productId: input.productId } });
  } else {
    base = await prisma.mediaJob.create({
      data: {
        kind: "BASE",
        userId: input.userId,
        productId: input.productId,
        draftKey,
        fingerprint,
        spec: spec as unknown as Prisma.InputJsonValue,
      },
      select: { id: true, status: true },
    });
  }
  const textFp = textFingerprint(fingerprint, montage, credit);
  // Passe des textes lancée pendant la saisie, avec les mêmes textes : reprise.
  const adopted = draftKey
    ? await adoptDraftText({
        userId: input.userId,
        draftKey,
        baseJobId: base.id,
        fingerprint: textFp,
        productId: input.productId,
      })
    : null;
  // Une seule vidéo en préparation par article.
  await cancelJobs(
    { productId: input.productId, kind: "TEXT", ...(adopted ? { id: { not: adopted.id } } : {}) },
    RUNNING,
  );
  await cancelJobs({ productId: input.productId, kind: "BASE", id: { not: base.id } }, RUNNING);
  if (draftKey) {
    await cancelJobs({ userId: input.userId, draftKey, kind: "BASE", id: { not: base.id } }, RUNNING);
    // Passes d'avance devenues fausses (prix ou titre changé ensuite).
    await cancelJobs({ userId: input.userId, draftKey, kind: "TEXT", productId: null }, RUNNING);
  }
  if (adopted) return { montage, job: adopted };
  const textSpec: TextJobSpec = { v: 1, montage, credit };
  const job = await prisma.mediaJob.create({
    data: {
      kind: "TEXT",
      userId: input.userId,
      productId: input.productId,
      draftKey,
      baseJobId: base.id,
      fingerprint: textFp,
      spec: textSpec as unknown as Prisma.InputJsonValue,
    },
    select: viewSelect,
  });
  await notifyMediaWorker(`new:${job.id}`);
  return { montage, job: toView(job) };
}

/** Article supprimé ou vidéo retirée : rendus en attente ou en cours annulés. */
export async function cancelMediaJobsForProduct(productId: string) {
  await cancelJobs({ productId }, RUNNING);
}

/** Vidéo de l'article (dernière passe des textes), pour l'écran « Publié ». */
export async function productMontageJob(userId: string, productId: string) {
  const row = await prisma.mediaJob.findFirst({
    where: { productId, userId, kind: "TEXT", status: { not: "CANCELLED" } },
    select: viewSelect,
    orderBy: { createdAt: "desc" },
  });
  return row ? toView(row) : null;
}
