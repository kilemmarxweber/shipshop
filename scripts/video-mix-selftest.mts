/**
 * Test de bout en bout du mixage musique + vidéo, sur la base LOCALE :
 * vidéo générée (mire + son 440 Hz), son vérifié de la bibliothèque,
 * mixage par le worker, échange dans l'article, contrôle ffprobe et
 * volumedetect, encodage habituel (VIDEO_PIPELINE=shadow pour le test),
 * remixage, retour arrière, son retiré. Tout est remis en état à la fin.
 *
 *   pnpm exec tsx scripts/video-mix-selftest.mts
 */
import "dotenv/config";
import { spawnSync } from "child_process";
import { mkdtemp, readFile, rm } from "fs/promises";
import { tmpdir } from "os";
import path from "path";
import { strict as assert } from "assert";

import { ffmpegBin, resolveFfmpegBin } from "../src/lib/ffmpeg.server";
import { videoPosterUrl } from "../src/lib/media";
import { prisma } from "../src/lib/prisma";
import { deleteUploadByPublicUrl, findUploadedFilePath, relativeUploadPathFromUrl, writeUploadBuffer } from "../src/lib/upload-file.server";
import { deleteVideoAsset } from "../src/lib/video/jobs.server";
import { processVideoAsset } from "../src/lib/video/worker.server";
import { revertMixesForSoundtrack, syncProductVideoMix } from "../src/lib/video-mix/jobs.server";
import { allVideosMixed, soundOf } from "../src/lib/video-mix/client";
import { isMixedVideoUrl } from "../src/lib/video-mix/plan";
import { claimNextMix, runMix } from "../src/lib/video-mix/worker.server";

if (!/localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL ?? "")) {
  throw new Error("Base locale seulement");
}
process.env.VIDEO_PIPELINE = "shadow";

const ff = (await resolveFfmpegBin()) || ffmpegBin();
const step = (text: string) => console.log(`• ${text}`);

function meanVolume(file: string, from: number, len: number) {
  const r = spawnSync(ff, ["-hide_banner", "-ss", String(from), "-t", String(len), "-i", file, "-af", "volumedetect", "-f", "null", "-"]);
  return Number(/mean_volume: (-?[\d.]+)/.exec(r.stderr.toString())?.[1] ?? NaN);
}

async function pathOf(url: string) {
  const file = await findUploadedFilePath(relativeUploadPathFromUrl(url)!);
  assert.ok(file, `fichier ${url}`);
  return file!;
}

async function runQueuedMix() {
  const mix = await claimNextMix();
  assert.ok(mix, "un mixage en file");
  const result = await runMix(mix!, new AbortController().signal);
  return { mix: mix!, result };
}

const created: { urls: string[]; assets: string[] } = { urls: [], assets: [] };
const track = await prisma.soundtrack.findFirst({
  where: { source: "FREE", verification: "SOURCE_VERIFIED", isActive: true },
  select: { id: true, title: true, audioUrl: true, durationMs: true },
});
assert.ok(track, "un son vérifié en base locale (lancer sounds-verify --apply)");
const product = await prisma.product.findFirst({
  where: { id: { startsWith: "seedshop_product" } },
  select: { id: true, images: true, soundtrackId: true, soundtrackStartMs: true, imageMotions: true },
});
assert.ok(product, "un article de démonstration");
const backup = { ...product! };
const productId = product!.id;

const dir = await mkdtemp(path.join(tmpdir(), "mix-selftest-"));
try {
  step(`son : ${track!.title} (${track!.durationMs} ms), article ${productId}`);
  const src = path.join(dir, "src.mp4");
  const gen = spawnSync(ff, [
    "-hide_banner", "-loglevel", "error", "-y",
    "-f", "lavfi", "-i", "testsrc=size=720x1280:rate=30:duration=12",
    "-f", "lavfi", "-i", "sine=frequency=440:duration=12",
    "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", src,
  ]);
  assert.equal(gen.status, 0, gen.stderr.toString());
  // Comme un envoi de l'app : la vidéo et sa vignette (même nom en .jpg).
  const base = `selftest/mix-src-${Date.now()}`;
  const original = await writeUploadBuffer(`${base}.mp4`, await readFile(src));
  const posterFile = path.join(dir, "src.jpg");
  assert.equal(spawnSync(ff, ["-hide_banner", "-loglevel", "error", "-y", "-i", src, "-frames:v", "1", posterFile]).status, 0);
  const poster = await writeUploadBuffer(`${base}.jpg`, await readFile(posterFile));
  assert.equal(poster.url, videoPosterUrl(original.url));
  created.urls.push(original.url, poster.url);
  const originalMedia = [poster.url, original.url];

  // Article photo + vidéo : pas de mixage (lecture séparée comme avant).
  await prisma.product.update({
    where: { id: productId },
    data: { images: [backup.images[0] ?? "/uploads/x.jpg", ...originalMedia], soundtrackId: track!.id, soundtrackStartMs: 3_000 },
  });
  assert.deepEqual(await syncProductVideoMix({ userId: "selftest", productId, settings: { musicVolume: 60 } }), []);
  step("article photo + vidéo : aucun mixage ✓");

  // Article vidéo seulement (vidéo + sa vignette) : mixage en file.
  await prisma.product.update({ where: { id: productId }, data: { images: originalMedia, imageMotions: [] } });
  const views = await syncProductVideoMix({ userId: "selftest", productId, settings: { musicVolume: 60, originalVolume: 100 } });
  assert.equal(views.length, 1);
  assert.equal(views[0]!.status, "QUEUED");
  step("article vidéo seulement : mixage en file ✓");

  const t0 = Date.now();
  const { result } = await runQueuedMix();
  assert.ok(result.outputUrl && isMixedVideoUrl(result.outputUrl));
  created.urls.push(result.outputUrl!, videoPosterUrl(result.outputUrl!));
  step(`mixage fait en ${Date.now() - t0} ms → ${result.outputUrl}`);

  const after = await prisma.product.findUnique({ where: { id: productId }, select: { images: true } });
  assert.deepEqual(
    after!.images,
    [videoPosterUrl(result.outputUrl!), result.outputUrl],
    "la vidéo de l'article (et sa vignette) sont la version finale",
  );
  assert.ok(await findUploadedFilePath(relativeUploadPathFromUrl(videoPosterUrl(result.outputUrl!))!), "vignette de la version finale");
  assert.ok(allVideosMixed(after!.images), "musique déjà dans la vidéo : pas de lecture séparée");
  assert.equal(soundOf({ images: after!.images, soundtrack: { audioUrl: track!.audioUrl } }), null);
  assert.ok(!allVideosMixed(originalMedia), "vidéo d'origine : musique jouée à part");
  assert.ok(await findUploadedFilePath(relativeUploadPathFromUrl(original.url)!), "l'origine est gardée");
  const out = await pathOf(result.outputUrl!);
  const probe = spawnSync(ff.replace(/ffmpeg(\.exe)?$/i, "ffprobe$1"), ["-v", "error", "-print_format", "json", "-show_streams", "-show_format", out]);
  const json = JSON.parse(probe.stdout.toString()) as { format: { duration: string }; streams: { codec_type: string; codec_name: string; sample_rate?: string }[] };
  const duration = Number(json.format.duration);
  assert.ok(Math.abs(duration - 12) <= 0.2, `durée ${duration}`);
  assert.ok(json.streams.some((s) => s.codec_type === "video" && s.codec_name === "h264"));
  assert.ok(json.streams.some((s) => s.codec_type === "audio" && s.codec_name === "aac" && s.sample_rate === "48000"));
  const start = meanVolume(out, 0, 0.15);
  const middle = meanVolume(out, 5, 2);
  assert.ok(middle > -40, `son présent (${middle} dB)`);
  step(`sortie : ${duration.toFixed(2)} s, h264 + aac 48 kHz, volume début ${start} dB / milieu ${middle} dB ✓`);

  // Encodage habituel de la version finale (qualités MP4).
  const asset = await prisma.videoAsset.findUnique({ where: { originalUrl: result.outputUrl! } });
  assert.ok(asset, "version finale envoyée à l'encodage");
  created.assets.push(asset!.id);
  await prisma.videoAsset.update({ where: { id: asset!.id }, data: { status: "RUNNING", attempts: 1 } });
  const report = await processVideoAsset({
    id: asset!.id,
    kind: "SHORT",
    sourcePath: asset!.sourcePath!,
    attempts: 1,
    fingerprint: asset!.fingerprint,
    maxDurationMs: asset!.maxDurationMs,
    ownerUserId: asset!.ownerUserId,
  });
  assert.equal(report.result, "DONE", report.error);
  const encoded = await prisma.videoAsset.findUnique({ where: { id: asset!.id }, select: { renditions: true } });
  step(`encodage après mixage : ${(encoded!.renditions as { label: string }[]).map((r) => r.label).join(", ")} ✓`);

  // Même réglage : rien à refaire. Autre réglage : retour à l'origine + nouveau mixage.
  const same = await syncProductVideoMix({ userId: "selftest", productId, settings: { musicVolume: 60, originalVolume: 100 } });
  assert.equal(same[0]!.status, "DONE");
  const changed = await syncProductVideoMix({ userId: "selftest", productId, settings: { musicVolume: 100, originalVolume: 0 } });
  assert.equal(changed[0]!.status, "QUEUED");
  assert.deepEqual((await prisma.product.findUnique({ where: { id: productId }, select: { images: true } }))!.images, originalMedia);
  step("réglage changé : retour à l'origine pendant le remixage ✓");
  const second = await runQueuedMix();
  created.urls.push(second.result.outputUrl!, videoPosterUrl(second.result.outputUrl!));
  const muted = await pathOf(second.result.outputUrl!);
  // Son d'origine coupé, fondu d'entrée : début plus bas que le milieu.
  assert.ok(meanVolume(muted, 0, 0.1) < meanVolume(muted, 5, 2), "fondu d'entrée");
  step("son d'origine coupé + fondu d'entrée ✓");

  // Musique retirée de l'article : retour à l'origine.
  await prisma.product.update({ where: { id: productId }, data: { soundtrackId: null } });
  await syncProductVideoMix({ userId: "selftest", productId });
  assert.deepEqual((await prisma.product.findUnique({ where: { id: productId }, select: { images: true } }))!.images, originalMedia);
  step("musique retirée : vidéo d'origine ✓");

  // Son retiré par la plateforme : vidéos rétablies.
  await prisma.product.update({ where: { id: productId }, data: { soundtrackId: track!.id } });
  await syncProductVideoMix({ userId: "selftest", productId, settings: { musicVolume: 80 } });
  const third = await runQueuedMix();
  created.urls.push(third.result.outputUrl!, videoPosterUrl(third.result.outputUrl!));
  assert.equal(await revertMixesForSoundtrack(track!.id), 1);
  assert.deepEqual((await prisma.product.findUnique({ where: { id: productId }, select: { images: true } }))!.images, originalMedia);
  step("son retiré : vidéo d'origine rétablie ✓");

  // Annulation pendant l'attente.
  await syncProductVideoMix({ userId: "selftest", productId, settings: { musicVolume: 70 } });
  await syncProductVideoMix({ userId: "selftest", productId, settings: null });
  assert.equal(await prisma.videoMix.count({ where: { productId, status: { in: ["QUEUED", "RUNNING"] } } }), 0);
  step("mixage annulé (videoMix: null) ✓");
  console.log("\nvideo-mix-selftest : OK");
} finally {
  await prisma.product.update({
    where: { id: productId },
    data: { images: backup.images, soundtrackId: backup.soundtrackId, soundtrackStartMs: backup.soundtrackStartMs, imageMotions: backup.imageMotions },
  });
  const assets = await prisma.videoAsset.findMany({
    where: { OR: [{ id: { in: created.assets } }, { originalUrl: { in: created.urls } }] },
    select: { id: true },
  });
  for (const { id } of assets) await deleteVideoAsset(id).catch(() => undefined);
  await prisma.videoMix.deleteMany({ where: { productId, userId: "selftest" } });
  for (const url of created.urls) await deleteUploadByPublicUrl(url);
  await rm(dir, { recursive: true, force: true });
  await prisma.$disconnect();
}
