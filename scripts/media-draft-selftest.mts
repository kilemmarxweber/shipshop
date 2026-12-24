/**
 * Test de bout en bout des rendus faits d'avance pendant la saisie, sur la
 * base LOCALE (worker appelé directement) :
 *
 * 1. vidéo à partir des photos : vidéo de base au « Suivant », passe des
 *    textes d'avance (titre + prix), reprise à la publication → article
 *    « prêt » tout de suite ; textes changés → nouvelle passe ; annulation
 *    en cascade ; ordre de la file (publié d'abord, voie rapide) ;
 * 2. musique + vidéo : mixage d'avance au « Suivant », repris fini ou en
 *    cours (le worker relit l'article), réglages changés → ancien annulé,
 *    abandon du brouillon.
 *
 * Tout est remis en état à la fin (article de démonstration, fichiers).
 *
 *   pnpm exec tsx scripts/media-draft-selftest.mts
 */
import "dotenv/config";
import { spawnSync } from "child_process";
import { mkdtemp, readFile, rm } from "fs/promises";
import { tmpdir } from "os";
import path from "path";
import { strict as assert } from "assert";

import { ffmpegBin, resolveFfmpegBin } from "../src/lib/ffmpeg.server";
import { videoPosterUrl } from "../src/lib/media";
import { Prisma } from "../src/generated/prisma/client";
import { prisma } from "../src/lib/prisma";
import {
  cancelMediaJob,
  requestBaseRender,
  requestTextRender,
} from "../src/lib/product-video/jobs.server";
import { applyProductMontage, montageTexts } from "../src/lib/product-video/product.server";
import { claimNextJob, runJob } from "../src/lib/product-video/worker.server";
import { deleteUploadByPublicUrl, writeUploadBuffer } from "../src/lib/upload-file.server";
import { deleteVideoAsset } from "../src/lib/video/jobs.server";
import {
  cancelDraftMixes,
  requestDraftVideoMixes,
  syncProductVideoMix,
} from "../src/lib/video-mix/jobs.server";
import { claimNextMix, runMix } from "../src/lib/video-mix/worker.server";

if (!/localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL ?? "")) {
  throw new Error("Base locale seulement");
}
process.env.VIDEO_PIPELINE = "shadow";

const ff = (await resolveFfmpegBin()) || ffmpegBin();
const step = (text: string) => console.log(`• ${text}`);
const signal = () => new AbortController().signal;
const stamp = Date.now().toString(36);
const draftKey = (n: number) => `selftest${stamp}d${n}`;

const product = await prisma.product.findFirst({
  where: { id: { startsWith: "seedshop_product" } },
  select: {
    id: true,
    shopId: true,
    title: true,
    priceCents: true,
    currency: true,
    images: true,
    soundtrackId: true,
    soundtrackStartMs: true,
    imageMotions: true,
    montage: true,
    montageStatus: true,
    montageVideoUrl: true,
    shop: { select: { name: true, ownerUserId: true } },
  },
});
assert.ok(product, "un article de démonstration");
const userId = product!.shop.ownerUserId ?? (await prisma.user.findFirst({ select: { id: true } }))!.id;
const track = await prisma.soundtrack.findFirst({
  where: { source: "FREE", verification: "SOURCE_VERIFIED", isActive: true },
  select: { id: true, title: true, durationMs: true },
});
assert.ok(track, "un son vérifié en base locale (lancer sounds-verify --apply)");
const productId = product!.id;
const uploads: string[] = [];

/** Fait tourner la file comme le worker, jusqu'à ce qu'elle soit vide. */
async function drain(lane: "all" | "fast" = "all") {
  const done: string[] = [];
  for (;;) {
    const text = await claimNextJob({ textOnly: true });
    if (text) {
      await runJob(text, signal());
      done.push(`${text.kind}:${text.productId ? "publié" : "brouillon"}`);
      continue;
    }
    const mix = await claimNextMix();
    if (mix) {
      await runMix(mix, signal());
      done.push(`MIX:${mix.productId ? "publié" : "brouillon"}`);
      continue;
    }
    if (lane === "fast") return done;
    const job = await claimNextJob();
    if (!job) return done;
    await runJob(job, signal());
    done.push(`${job.kind}:${job.productId ? "publié" : "brouillon"}`);
  }
}

const dir = await mkdtemp(path.join(tmpdir(), "draft-selftest-"));
try {
  // ── 1. Vidéo à partir des photos ──────────────────────────────────────
  const photos: string[] = [];
  for (const [i, color] of ["red", "teal"].entries()) {
    const file = path.join(dir, `p${i}.jpg`);
    const gen = spawnSync(ff, ["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", `color=c=${color}:size=900x1200`, "-frames:v", "1", file]);
    assert.equal(gen.status, 0, gen.stderr.toString());
    const saved = await writeUploadBuffer(`selftest/draft-${stamp}-${i}.jpg`, await readFile(file));
    uploads.push(saved.url);
    photos.push(saved.url);
  }
  const req = {
    templateId: "vitrine",
    durationMs: 15_000,
    images: photos,
    soundtrackId: track!.id,
    soundStartMs: 0,
    shopId: product!.shopId,
  };
  const texts = (title: string, priceCents: number) =>
    montageTexts({ title, priceCents, currency: product!.currency, shopName: product!.shop.name });

  const dk1 = draftKey(1);
  const base = await requestBaseRender(userId, dk1, req);
  step(`« Suivant » : vidéo de base ${base.status}`);
  const text1 = await requestTextRender(userId, dk1, req, texts("Robe test", 2_500));
  const again = await requestTextRender(userId, dk1, req, texts("Robe test", 2_500));
  assert.equal(again.id, text1.id, "mêmes textes = même passe");
  const text2 = await requestTextRender(userId, dk1, req, texts("Robe test", 3_000));
  assert.notEqual(text2.id, text1.id);
  assert.equal((await prisma.mediaJob.findUnique({ where: { id: text1.id } }))!.status, "CANCELLED");
  step("prix changé : l'ancienne passe des textes est annulée");

  // La passe des textes attend sa vidéo de base (voie rapide : rien à prendre).
  assert.deepEqual(await drain("fast"), [], "voie rapide : jamais de vidéo de base");
  let t = Date.now();
  const order = await drain();
  assert.deepEqual(order, ["BASE:brouillon", "TEXT:brouillon"]);
  step(`pendant la saisie : base + textes faits en ${((Date.now() - t) / 1000).toFixed(1)} s (${order.join(", ")})`);

  // Publication avec les mêmes textes : reprise, prête tout de suite.
  const published = {
    ...product!,
    title: "Robe test",
    priceCents: 3_000,
    images: photos,
    soundtrackId: track!.id,
    soundtrackStartMs: 0,
  };
  t = Date.now();
  const video = await applyProductMontage({
    userId,
    product: published,
    shopName: product!.shop.name,
    montage: { templateId: "vitrine", durationMs: 15_000, draftKey: dk1 },
  });
  const publishMs = Date.now() - t;
  assert.ok(video);
  assert.equal(video!.montageJob.id, text2.id, "passe d'avance reprise");
  assert.equal(video!.montageJob.status, "DONE");
  let row = await prisma.product.findUnique({ where: { id: productId }, select: { montageStatus: true, montageVideoUrl: true } });
  assert.equal(row!.montageStatus, "READY");
  assert.equal(row!.montageVideoUrl, video!.montageJob.outputUrl);
  step(`publication : vidéo PRÊTE dès la réponse (${publishMs} ms)`);

  // Comparaison : sans passe d'avance (titre changé au dernier moment).
  t = Date.now();
  const late = await applyProductMontage({
    userId,
    product: { ...published, title: "Robe test modifiée" },
    shopName: product!.shop.name,
    montage: { templateId: "vitrine", durationMs: 15_000, draftKey: dk1 },
  });
  assert.equal(late!.montageJob.status, "QUEUED");
  assert.notEqual(late!.montageJob.id, text2.id);
  assert.deepEqual(await drain(), ["TEXT:publié"], "même vidéo de base, nouvelle passe des textes");
  row = await prisma.product.findUnique({ where: { id: productId }, select: { montageStatus: true, montageVideoUrl: true } });
  assert.equal(row!.montageStatus, "READY");
  step(`titre changé au dernier moment : textes refaits après publication en ${((Date.now() - t) / 1000).toFixed(1)} s`);

  // Passe d'avance rattachée PENDANT son rendu : le worker relit l'article.
  const dk2 = draftKey(2);
  await requestBaseRender(userId, dk2, req);
  await drain();
  const early = await requestTextRender(userId, dk2, req, texts("Robe test 2", 3_000));
  const claimed = await claimNextJob({ textOnly: true });
  assert.equal(claimed?.id, early.id);
  assert.equal(claimed?.productId, null, "pris par le worker avant la publication");
  const during = await applyProductMontage({
    userId,
    product: { ...published, title: "Robe test 2" },
    shopName: product!.shop.name,
    montage: { templateId: "vitrine", durationMs: 15_000, draftKey: dk2 },
  });
  assert.equal(during!.montageJob.id, early.id);
  assert.equal(during!.montageJob.status, "RUNNING");
  await runJob(claimed!, signal());
  row = await prisma.product.findUnique({ where: { id: productId }, select: { montageStatus: true, montageVideoUrl: true } });
  assert.equal(row!.montageStatus, "READY");
  assert.match(row!.montageVideoUrl ?? "", new RegExp(early.id));
  step("passe rattachée pendant son rendu : l'article devient prêt à la fin");

  // Annulation de la vidéo de base (modèle changé) : ses textes d'avance aussi.
  const dk3 = draftKey(3);
  const base3 = await requestBaseRender(userId, dk3, { ...req, templateId: "defile" });
  const text3 = await requestTextRender(userId, dk3, { ...req, templateId: "defile" }, texts("Robe test 3", 3_000));
  assert.ok(await cancelMediaJob(userId, base3.id));
  assert.equal((await prisma.mediaJob.findUnique({ where: { id: text3.id } }))!.status, "CANCELLED");
  step("vidéo de base annulée : sa passe des textes d'avance aussi");

  // ── 2. Musique + vidéo ────────────────────────────────────────────────
  const src = path.join(dir, "src.mp4");
  const gen = spawnSync(ff, [
    "-hide_banner", "-loglevel", "error", "-y",
    "-f", "lavfi", "-i", "testsrc=size=720x1280:rate=30:duration=12",
    "-f", "lavfi", "-i", "sine=frequency=440:duration=12",
    "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", src,
  ]);
  assert.equal(gen.status, 0, gen.stderr.toString());
  const videoUrl = (await writeUploadBuffer(`selftest/draft-${stamp}.mp4`, await readFile(src))).url;
  const posterFile = path.join(dir, "poster.jpg");
  spawnSync(ff, ["-hide_banner", "-loglevel", "error", "-y", "-i", src, "-frames:v", "1", posterFile]);
  const posterUrl = (await writeUploadBuffer(`selftest/draft-${stamp}.jpg`, await readFile(posterFile))).url;
  uploads.push(videoUrl, posterUrl);
  assert.equal(posterUrl, videoPosterUrl(videoUrl));
  const settings = { musicVolume: 60, originalVolume: 100, fadeIn: true, fadeOut: true };

  const dk4 = draftKey(4);
  const [draft] = await requestDraftVideoMixes({ userId, draftKey: dk4, videos: [videoUrl], soundtrackId: track!.id, soundStartMs: 0, settings });
  const [same] = await requestDraftVideoMixes({ userId, draftKey: dk4, videos: [videoUrl], soundtrackId: track!.id, soundStartMs: 0, settings });
  assert.equal(same!.id, draft!.id, "mêmes réglages = même mixage");
  t = Date.now();
  assert.deepEqual(await drain("fast"), ["MIX:brouillon"], "le mixage passe sur la voie rapide");
  step(`« Suivant » : mixage d'avance fait en ${((Date.now() - t) / 1000).toFixed(1)} s`);
  const draftRow = await prisma.videoMix.findUnique({ where: { id: draft!.id } });
  assert.equal(draftRow!.status, "DONE");
  assert.equal(await prisma.videoAsset.count({ where: { originalUrl: draftRow!.outputUrl! } }), 0, "pas d'encodage pour un brouillon");

  // Publication : article créé avec la vidéo d'origine, mixage repris.
  await prisma.product.update({
    where: { id: productId },
    data: { images: [posterUrl, videoUrl], soundtrackId: track!.id, soundtrackStartMs: 0 },
  });
  t = Date.now();
  const views = await syncProductVideoMix({ userId, productId, settings, draftKey: dk4 });
  assert.equal(views[0]!.id, draft!.id);
  assert.equal(views[0]!.status, "DONE");
  const shown = await prisma.product.findUnique({ where: { id: productId }, select: { images: true } });
  assert.deepEqual(shown!.images, [videoPosterUrl(draftRow!.outputUrl!), draftRow!.outputUrl]);
  assert.equal(await prisma.videoAsset.count({ where: { originalUrl: draftRow!.outputUrl! } }), 1, "encodage lancé à la publication");
  step(`publication : version mixée affichée dès la réponse (${Date.now() - t} ms)`);

  // Réglages changés au dernier moment, brouillon repris pendant la file.
  const dk5 = draftKey(5);
  const louder = { ...settings, musicVolume: 90 };
  const [queued] = await requestDraftVideoMixes({ userId, draftKey: dk5, videos: [videoUrl], soundtrackId: track!.id, soundStartMs: 0, settings: louder });
  const views5 = await syncProductVideoMix({ userId, productId, settings: louder, draftKey: dk5 });
  assert.equal(views5[0]!.id, queued!.id);
  assert.equal(views5[0]!.status, "QUEUED");
  let images = (await prisma.product.findUnique({ where: { id: productId }, select: { images: true } }))!.images;
  assert.deepEqual(images, [posterUrl, videoUrl], "ancienne version retirée, origine en attendant");
  assert.equal((await prisma.videoMix.findUnique({ where: { id: draft!.id } }))!.status, "REVERTED");
  assert.deepEqual(await drain(), ["MIX:publié"]);
  const mixed5 = await prisma.videoMix.findUnique({ where: { id: queued!.id } });
  images = (await prisma.product.findUnique({ where: { id: productId }, select: { images: true } }))!.images;
  assert.deepEqual(images, [videoPosterUrl(mixed5!.outputUrl!), mixed5!.outputUrl]);
  step("mixage repris en attente : le worker relit l'article et pose la version finale");

  // Brouillon modifié puis abandonné.
  const dk6 = draftKey(6);
  const [a] = await requestDraftVideoMixes({ userId, draftKey: dk6, videos: [videoUrl], soundtrackId: track!.id, soundStartMs: 0, settings });
  const [b] = await requestDraftVideoMixes({ userId, draftKey: dk6, videos: [videoUrl], soundtrackId: track!.id, soundStartMs: 0, settings: louder });
  assert.equal((await prisma.videoMix.findUnique({ where: { id: a!.id } }))!.status, "CANCELLED");
  await cancelDraftMixes(userId, dk6);
  assert.equal((await prisma.videoMix.findUnique({ where: { id: b!.id } }))!.status, "CANCELLED");
  step("réglages changés puis brouillon abandonné : mixages annulés");

  console.log("\nOK : tous les contrôles sont passés.");
} finally {
  // Remise en état : article, rendus, mixages, encodages, fichiers.
  await prisma.product.update({
    where: { id: productId },
    data: {
      images: product!.images,
      soundtrackId: product!.soundtrackId,
      soundtrackStartMs: product!.soundtrackStartMs,
      imageMotions: product!.imageMotions,
      montage: product!.montage === null ? Prisma.DbNull : (product!.montage as Prisma.InputJsonValue),
      montageStatus: product!.montageStatus,
      montageVideoUrl: product!.montageVideoUrl,
    },
  });
  const jobs = await prisma.mediaJob.findMany({
    where: { OR: [{ draftKey: { startsWith: `selftest${stamp}` } }, { productId, createdAt: { gte: new Date(Date.now() - 3_600_000) } }] },
    select: { id: true, outputUrl: true, posterUrl: true },
  });
  for (const job of jobs) {
    if (job.outputUrl) await deleteUploadByPublicUrl(job.outputUrl).catch(() => undefined);
    if (job.posterUrl) await deleteUploadByPublicUrl(job.posterUrl).catch(() => undefined);
  }
  await prisma.mediaJob.deleteMany({ where: { id: { in: jobs.map((j) => j.id) } } });
  const mixes = await prisma.videoMix.findMany({
    where: { OR: [{ draftKey: { startsWith: `selftest${stamp}` } }, { originalUrl: { in: uploads } }] },
    select: { id: true, outputUrl: true },
  });
  for (const mix of mixes) {
    if (!mix.outputUrl) continue;
    const assets = await prisma.videoAsset.findMany({ where: { originalUrl: mix.outputUrl }, select: { id: true } });
    for (const asset of assets) await deleteVideoAsset(asset.id).catch(() => undefined);
    await deleteUploadByPublicUrl(mix.outputUrl).catch(() => undefined);
    await deleteUploadByPublicUrl(videoPosterUrl(mix.outputUrl)).catch(() => undefined);
  }
  await prisma.videoMix.deleteMany({ where: { id: { in: mixes.map((m) => m.id) } } });
  for (const url of uploads) await deleteUploadByPublicUrl(url).catch(() => undefined);
  await rm(dir, { recursive: true, force: true });
  console.log(`ménage : ${jobs.length} rendu(s), ${mixes.length} mixage(s), ${uploads.length} fichier(s) d'essai supprimés`);
  await prisma.$disconnect();
}
