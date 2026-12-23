/**
 * Musique posée sur la vidéo d'un article : file de mixage (table
 * video_mix), traitée par le worker média (scripts/media-worker.mts).
 *
 * - La vidéo d'origine n'est jamais modifiée ni supprimée : la version
 *   finale (/uploads/videos/mix/<id>.mp4) la remplace dans l'article une
 *   fois validée, et l'origine sert au retour arrière et aux remixages.
 * - Articles « vidéo seulement » : une photo dans l'article = pas de mixage
 *   (lecture séparée comme avant).
 * - Son retiré, bloqué ou changé : l'article revient à la vidéo d'origine
 *   (puis nouveau mixage si un son est encore choisi).
 * - Studio : au « Suivant », le mixage du brouillon démarre pendant la
 *   saisie du prix (`requestDraftVideoMixes`) ; la publication le reprend
 *   s'il correspond, souvent déjà fini.
 */
import { getAppConfig } from "@/lib/content-source";
import { prisma, withDbRetry } from "@/lib/prisma";
import { isVideoUrl, videoPosterUrl } from "@/lib/media";
import { clampSoundtrackStartMs } from "@/lib/montage";
import { notifyMediaWorker } from "@/lib/product-video/jobs.server";
import { findUploadedFilePath, relativeUploadPathFromUrl } from "@/lib/upload-file.server";
import { videoPipelineMode } from "@/lib/video/flag";
import { deleteVideoAsset, enqueueVideoAsset } from "@/lib/video/jobs.server";
import { creditLine } from "@/lib/sounds/license";
import { isUsableTrack } from "@/lib/sounds/library.server";
import {
  isMixedVideoUrl,
  isVideoOnlyMedia,
  mixFingerprint,
  normalizeMixSettings,
  type MixAttribution,
  type MixSettings,
} from "@/lib/video-mix/plan";

const ACTIVE = ["QUEUED", "RUNNING"];

export const soundtrackMixSelect = {
  id: true,
  title: true,
  artist: true,
  audioUrl: true,
  durationMs: true,
  source: true,
  isActive: true,
  verification: true,
  verifiedAt: true,
  license: true,
  licenseVersion: true,
  licenseUrl: true,
  creditUrl: true,
  creatorUrl: true,
  provider: true,
} as const;

type MixSoundtrack = {
  title: string;
  artist: string;
  license: string | null;
  licenseVersion: string | null;
  licenseUrl: string | null;
  creditUrl: string | null;
  creatorUrl: string | null;
  provider: string | null;
  verification: string;
  verifiedAt: Date | null;
};

export function attributionOf(track: MixSoundtrack): MixAttribution {
  return {
    title: track.title,
    artist: track.artist,
    license: track.license,
    licenseVersion: track.licenseVersion,
    licenseUrl: track.licenseUrl,
    sourceUrl: track.creditUrl,
    creatorUrl: track.creatorUrl,
    provider: track.provider,
    credit: creditLine(track),
    verification: track.verification,
    verifiedAt: track.verifiedAt ? track.verifiedAt.toISOString() : null,
  };
}

function settingsOf(row: {
  musicStartMs: number;
  musicVolume: number;
  originalVolume: number;
  fadeIn: boolean;
  fadeOut: boolean;
}): MixSettings {
  return normalizeMixSettings(row);
}

/**
 * Vidéo affichée → vidéo d'origine (une version mixée renvoie à son
 * origine, et sa vignette à la vignette d'origine).
 */
async function originalsOf(productId: string, images: string[]) {
  const outputs = images.filter(isMixedVideoUrl);
  const rows = outputs.length
    ? await prisma.videoMix.findMany({
        where: { productId, outputUrl: { in: outputs } },
        select: { outputUrl: true, originalUrl: true },
      })
    : [];
  const byOutput = new Map<string, string>();
  for (const row of rows) {
    byOutput.set(row.outputUrl!, row.originalUrl);
    byOutput.set(videoPosterUrl(row.outputUrl!), videoPosterUrl(row.originalUrl));
  }
  return images.map((url) => byOutput.get(url) ?? url);
}

/**
 * Montre `shown` à la place de la vidéo `index`, et sa vignette à la place
 * de la vignette de la vidéo d'avant (si l'article en a une).
 */
export function showVideo(images: string[], index: number, shown: string) {
  const before = images[index]!;
  images[index] = shown;
  const poster = images.indexOf(videoPosterUrl(before));
  if (poster >= 0 && before !== shown) images[poster] = videoPosterUrl(shown);
}

/** Annule les mixages en attente ou en cours (le worker arrête ffmpeg). */
async function cancelActive(where: { productId: string; originalUrl?: string }) {
  const rows = await prisma.videoMix.findMany({
    where: { ...where, status: { in: ACTIVE } },
    select: { id: true },
  });
  if (!rows.length) return;
  await prisma.videoMix.updateMany({
    where: { id: { in: rows.map((r) => r.id) }, status: { in: ACTIVE } },
    data: { status: "CANCELLED" },
  });
  for (const row of rows) await notifyMediaWorker(`cancel:${row.id}`);
}

/**
 * Versions remplacées : leur encodage (qualités) en attente est abandonné
 * (les fichiers eux-mêmes sont supprimés plus tard par le ménage du worker).
 */
async function markReverted(where: { productId: string; originalUrl?: string }) {
  const rows = await prisma.videoMix.findMany({
    where: { ...where, status: "DONE" },
    select: { id: true, outputUrl: true },
  });
  if (!rows.length) return;
  await prisma.videoMix.updateMany({ where: { id: { in: rows.map((r) => r.id) } }, data: { status: "REVERTED" } });
  const outputs = rows.map((r) => r.outputUrl).filter((url): url is string => Boolean(url));
  const queued = outputs.length
    ? await prisma.videoAsset.findMany({
        where: { originalUrl: { in: outputs }, status: { in: ["QUEUED", "FAILED"] } },
        select: { id: true },
      })
    : [];
  for (const asset of queued) await deleteVideoAsset(asset.id).catch(() => undefined);
}

/**
 * L'article revient aux vidéos d'origine ; mixages finis → REVERTED,
 * en cours → CANCELLED. Rien n'est supprimé.
 */
export async function revertProductMixes(productId: string) {
  await cancelActive({ productId });
  const product = await prisma.product.findUnique({ where: { id: productId }, select: { images: true } });
  if (product) {
    const originals = await originalsOf(productId, product.images);
    if (originals.some((url, i) => url !== product.images[i])) {
      await prisma.product.update({ where: { id: productId }, data: { images: originals } });
    }
  }
  await markReverted({ productId });
}

export type VideoMixView = { id: string; status: string; originalUrl: string; outputUrl: string | null };

/**
 * Met l'article en accord avec son son et ses réglages : garde un mixage
 * identique, sinon annule l'ancien, revient à l'origine et en lance un
 * nouveau. `settings` : réglages envoyés par l'app ; null = plus de mixage ;
 * undefined = réglages du dernier mixage (aucun = rien à faire, lecture
 * séparée comme avant).
 */
export async function syncProductVideoMix(input: {
  userId: string;
  productId: string;
  settings?: Partial<MixSettings> | null;
  /** Brouillon du studio : son mixage fait d'avance est repris s'il correspond. */
  draftKey?: string | null;
}): Promise<VideoMixView[]> {
  const product = await withDbRetry(() =>
    prisma.product.findUnique({
      where: { id: input.productId },
      select: { id: true, images: true, soundtrackId: true, soundtrackStartMs: true },
    }),
  );
  if (!product) return [];

  if (input.settings === null) {
    await revertProductMixes(product.id);
    return [];
  }
  let base: MixSettings | null = input.settings ? normalizeMixSettings(input.settings) : null;
  if (!base) {
    const last = await prisma.videoMix.findFirst({
      where: { productId: product.id, status: { not: "REVERTED" } },
      orderBy: { createdAt: "desc" },
    });
    if (!last) return [];
    base = settingsOf(last);
  }
  // Le passage choisi est celui de l'article (même réglage que la lecture séparée).
  const settings: MixSettings = { ...base, musicStartMs: Math.max(0, product.soundtrackStartMs ?? 0) };

  const videosOnly = isVideoOnlyMedia(product.images);
  const soundtrack = product.soundtrackId
    ? await prisma.soundtrack.findUnique({ where: { id: product.soundtrackId }, select: soundtrackMixSelect })
    : null;
  const usable = soundtrack && isUsableTrack(soundtrack) && soundtrack.audioUrl.startsWith("/");
  if (!videosOnly || !soundtrack || !usable) {
    await revertProductMixes(product.id);
    return [];
  }

  const originals = await originalsOf(product.id, product.images);
  const images = [...product.images];
  const views: VideoMixView[] = [];
  let wake = false;
  for (const [i, originalUrl] of originals.entries()) {
    // Vignettes : suivent leur vidéo (showVideo), jamais mixées.
    if (!isVideoUrl(originalUrl)) continue;
    const fingerprint = mixFingerprint({
      originalUrl,
      soundtrackId: soundtrack.id,
      audioUrl: soundtrack.audioUrl,
      settings,
    });
    const same = await prisma.videoMix.findFirst({
      where: { productId: product.id, fingerprint, status: { in: [...ACTIVE, "DONE"] } },
      orderBy: { createdAt: "desc" },
      select: { id: true, status: true, outputUrl: true },
    });
    if (same) {
      if (same.status === "DONE" && same.outputUrl) showVideo(images, i, same.outputUrl);
      views.push({ id: same.id, status: same.status, originalUrl, outputUrl: same.outputUrl });
      continue;
    }
    // Autre son ou autres réglages : l'ancienne version n'est plus juste.
    await cancelActive({ productId: product.id, originalUrl });
    await markReverted({ productId: product.id, originalUrl });
    showVideo(images, i, originalUrl);
    // Mixage lancé d'avance au « Suivant » (même vidéo, son et réglages) :
    // rattaché à l'article ; fini, il s'affiche tout de suite.
    const draft = input.draftKey
      ? await adoptDraftMix({ userId: input.userId, draftKey: input.draftKey, productId: product.id, fingerprint })
      : null;
    if (draft) {
      if (draft.status === "DONE" && draft.outputUrl) {
        showVideo(images, i, draft.outputUrl);
        await queueMixRenditions({ userId: input.userId, outputUrl: draft.outputUrl, productId: product.id }, true);
      }
      views.push({ id: draft.id, status: draft.status, originalUrl, outputUrl: draft.outputUrl });
      continue;
    }
    const created = await prisma.videoMix.create({
      data: {
        userId: input.userId,
        productId: product.id,
        originalUrl,
        soundtrackId: soundtrack.id,
        ...settings,
        fingerprint,
        attribution: attributionOf(soundtrack),
      },
      select: { id: true, status: true },
    });
    views.push({ ...created, originalUrl, outputUrl: null });
    wake = true;
  }
  await writeImageChanges(product.id, product.images, images);
  if (input.draftKey) await cancelDraftMixes(input.userId, input.draftKey);
  if (wake) await notifyMediaWorker("video_mix");
  return views;
}

/**
 * Écrit seulement les cases changées, et seulement si elles n'ont pas bougé
 * depuis la lecture (le worker peut avoir posé une version finale entre-temps).
 */
async function writeImageChanges(productId: string, before: string[], after: string[]) {
  const changes = after.flatMap((url, i) => (url !== before[i] ? [{ i, from: before[i], to: url }] : []));
  if (!changes.length) return;
  await prisma.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<{ images: string[] }[]>`
      SELECT images FROM product WHERE id = ${productId} FOR UPDATE`;
    const current = rows[0]?.images;
    if (!current) return;
    const next = [...current];
    for (const change of changes) if (next[change.i] === change.from) next[change.i] = change.to;
    if (next.some((url, i) => url !== current[i])) {
      await tx.product.update({ where: { id: productId }, data: { images: next } });
    }
  });
}

/** Encodage habituel (qualités 480p/720p) d'une version finale : jamais bloquant. */
export async function queueMixRenditions(
  mix: { userId: string; outputUrl: string; productId: string | null },
  onlyIfMissing = false,
) {
  if (videoPipelineMode() === "off") return;
  try {
    if (onlyIfMissing && (await prisma.videoAsset.count({ where: { originalUrl: mix.outputUrl } }))) return;
    const rel = relativeUploadPathFromUrl(mix.outputUrl);
    const file = rel ? await findUploadedFilePath(rel) : null;
    if (!file) return;
    await enqueueVideoAsset({
      ownerUserId: mix.userId,
      originalUrl: mix.outputUrl,
      kind: "SHORT",
      source: { path: file },
      ext: "mp4",
      productId: mix.productId,
    });
  } catch (error) {
    console.error("[video-mix] encodage non lancé", error);
  }
}

const DRAFT_STATUSES = [...ACTIVE, "DONE"];

/** Publication : rattache à l'article le mixage du brouillon qui correspond. */
async function adoptDraftMix(input: { userId: string; draftKey: string; productId: string; fingerprint: string }) {
  const draft = await prisma.videoMix.findFirst({
    where: {
      userId: input.userId,
      draftKey: input.draftKey,
      productId: null,
      fingerprint: input.fingerprint,
      status: { in: DRAFT_STATUSES },
    },
    orderBy: { createdAt: "desc" },
    select: { id: true },
  });
  if (!draft) return null;
  const adopted = await prisma.videoMix.updateMany({
    where: { id: draft.id, productId: null, status: { in: DRAFT_STATUSES } },
    data: { productId: input.productId },
  });
  if (!adopted.count) return null;
  // Relu après le rattachement : fini entre-temps = DONE vu ici ; sinon le
  // worker relit l'article (verrou sur la ligne) et pose la version finale.
  return prisma.videoMix.findUnique({
    where: { id: draft.id },
    select: { id: true, status: true, outputUrl: true },
  });
}

/**
 * Mixages du brouillon pas (ou plus) repris : annulés (le worker arrête
 * ffmpeg) ; les fichiers finis sont effacés par le ménage après 24 h.
 */
export async function cancelDraftMixes(userId: string, draftKey: string, keep: string[] = []) {
  const rows = await prisma.videoMix.findMany({
    where: { userId, draftKey, productId: null, status: { in: DRAFT_STATUSES }, id: { notIn: keep } },
    select: { id: true, status: true },
  });
  if (!rows.length) return;
  await prisma.videoMix.updateMany({
    where: { id: { in: rows.map((r) => r.id) }, productId: null, status: { in: DRAFT_STATUSES } },
    data: { status: "CANCELLED" },
  });
  for (const row of rows) {
    if (row.status !== "DONE") await notifyMediaWorker(`cancel:${row.id}`);
  }
}

export class DraftMixError extends Error {}

/**
 * Studio, au « Suivant » (article « vidéo seulement » avec musique) : le
 * mixage démarre pendant la saisie du prix, rattaché au brouillon. Réglages
 * et passage de la musique calculés comme à la publication (même empreinte).
 * Un seul jeu de mixages par brouillon : l'ancien est annulé.
 */
export async function requestDraftVideoMixes(input: {
  userId: string;
  draftKey: string;
  videos: string[];
  soundtrackId: string;
  soundStartMs?: number | null;
  settings?: Partial<MixSettings> | null;
}): Promise<VideoMixView[]> {
  const videos = [...new Set(input.videos)]
    .filter((url) => isVideoUrl(url) && !isMixedVideoUrl(url) && relativeUploadPathFromUrl(url))
    .slice(0, 12);
  if (!videos.length) throw new DraftMixError("Vidéo pas encore envoyée : réessaie dans un instant.");
  const soundtrack = await withDbRetry(() =>
    prisma.soundtrack.findUnique({ where: { id: input.soundtrackId }, select: soundtrackMixSelect }),
  );
  if (!soundtrack || !isUsableTrack(soundtrack) || !soundtrack.audioUrl.startsWith("/")) {
    // Son pas mixable (la publication jouera la musique à part, comme avant).
    await cancelDraftMixes(input.userId, input.draftKey);
    return [];
  }
  const cfg = await getAppConfig();
  const settings: MixSettings = {
    ...normalizeMixSettings(input.settings ?? null),
    musicStartMs: clampSoundtrackStartMs(input.soundStartMs ?? 0, soundtrack.durationMs, cfg.clipMs),
  };
  const views: VideoMixView[] = [];
  let wake = false;
  for (const originalUrl of videos) {
    const fingerprint = mixFingerprint({
      originalUrl,
      soundtrackId: soundtrack.id,
      audioUrl: soundtrack.audioUrl,
      settings,
    });
    const same = await prisma.videoMix.findFirst({
      where: {
        userId: input.userId,
        draftKey: input.draftKey,
        productId: null,
        fingerprint,
        status: { in: DRAFT_STATUSES },
      },
      orderBy: { createdAt: "desc" },
      select: { id: true, status: true, outputUrl: true },
    });
    if (same) {
      views.push({ ...same, originalUrl });
      continue;
    }
    const created = await prisma.videoMix.create({
      data: {
        userId: input.userId,
        draftKey: input.draftKey,
        originalUrl,
        soundtrackId: soundtrack.id,
        ...settings,
        fingerprint,
        attribution: attributionOf(soundtrack),
      },
      select: { id: true, status: true, outputUrl: true },
    });
    views.push({ ...created, originalUrl });
    wake = true;
  }
  await cancelDraftMixes(
    input.userId,
    input.draftKey,
    views.map((v) => v.id),
  );
  if (wake) await notifyMediaWorker("video_mix");
  return views;
}

/**
 * Son retiré (licence invalide, réclamation) : chaque article concerné
 * revient à sa vidéo d'origine ; les mixages passent en REVERTED.
 */
export async function revertMixesForSoundtrack(soundtrackId: string) {
  const products = await prisma.videoMix.findMany({
    where: { soundtrackId, productId: { not: null }, status: { in: [...ACTIVE, "DONE"] } },
    select: { productId: true },
    distinct: ["productId"],
  });
  for (const { productId } of products) await revertProductMixes(productId!);
  return products.length;
}
