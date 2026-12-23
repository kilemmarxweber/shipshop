/**
 * Worker des versions vidéo (qualités MP4, miniature ; HLS pour les longues).
 *
 *   pm2 start "pnpm exec tsx scripts/video-worker.mts" --name shipshop-video
 *
 * - une vidéo à la fois, priorité basse, ffmpeg limité à VIDEO_FFMPEG_THREADS
 *   fils (2 par défaut) : le site reste fluide ;
 * - lit la file toutes les 3 s (table video_asset, pas media_job) ;
 * - pause : si le fichier VIDEO_WORKER_PAUSE_FILE existe, aucune nouvelle
 *   vidéo n'est prise (celle en cours se termine) ;
 * - toutes les 5 min : relance des tâches muettes ; toutes les 6 h : sources
 *   de plus de 30 jours et envois abandonnés (24 h) effacés ;
 * - arrêt propre (SIGINT/SIGTERM) : l'encodage en cours est coupé et la
 *   vidéo repart dans la file sans compter l'essai.
 *
 * Ne fait rien d'utile tant que VIDEO_PIPELINE vaut off (aucune vidéo n'est
 * mise en file). `--once` : vide la file puis s'arrête (tests).
 */
import "dotenv/config";
import { existsSync } from "fs";
import os from "os";

import { prisma } from "../src/lib/prisma";
import {
  claimNextVideoAsset,
  purgeAbandonedVideoUploads,
  purgeVideoSources,
  requeueStaleVideoAssets,
} from "../src/lib/video/jobs.server";
import { processVideoAsset } from "../src/lib/video/worker.server";

const ONCE = process.argv.includes("--once");
const POLL_MS = 3_000;
const STALE_EVERY_MS = 5 * 60_000;
const PURGE_EVERY_MS = 6 * 60 * 60_000;
const PAUSE_FILE = (process.env.VIDEO_WORKER_PAUSE_FILE ?? "").trim();

try {
  os.setPriority(19);
} catch {
  // Pas le droit de baisser la priorité : on continue quand même.
}

let stopping = false;
let current: AbortController | null = null;

function log(event: string, data: Record<string, unknown> = {}) {
  console.log(JSON.stringify({ at: new Date().toISOString(), event, ...data }));
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function stop(signal: string) {
  if (stopping) return;
  stopping = true;
  log("stop", { signal });
  current?.abort();
}
process.on("SIGINT", () => stop("SIGINT"));
process.on("SIGTERM", () => stop("SIGTERM"));

async function maintenance(kind: "stale" | "purge") {
  try {
    if (kind === "stale") {
      const n = await requeueStaleVideoAssets();
      if (n) log("stale-requeued", { count: n });
    } else {
      const n = await purgeVideoSources();
      if (n) log("sources-purged", { count: n });
      const m = await purgeAbandonedVideoUploads();
      if (m) log("uploads-abandoned", { count: m });
    }
  } catch (error) {
    log("maintenance-error", { kind, error: String(error) });
  }
}

async function main() {
  log("start", { once: ONCE, pid: process.pid });
  await maintenance("stale");
  let lastStale = Date.now();
  let lastPurge = 0;
  while (!stopping) {
    const now = Date.now();
    if (now - lastStale > STALE_EVERY_MS) {
      lastStale = now;
      await maintenance("stale");
    }
    if (now - lastPurge > PURGE_EVERY_MS) {
      lastPurge = now;
      await maintenance("purge");
    }
    if (PAUSE_FILE && existsSync(PAUSE_FILE)) {
      if (ONCE) break;
      await sleep(POLL_MS);
      continue;
    }
    let asset;
    try {
      asset = await claimNextVideoAsset();
    } catch (error) {
      log("claim-error", { error: String(error) });
      if (ONCE) break;
      await sleep(POLL_MS * 3);
      continue;
    }
    if (!asset) {
      if (ONCE) break;
      await sleep(POLL_MS);
      continue;
    }
    current = new AbortController();
    log("claimed", { id: asset.id, kind: asset.kind, attempt: asset.attempts });
    const report = await processVideoAsset(asset, { signal: current.signal });
    current = null;
    log("processed", report);
  }
  await prisma.$disconnect();
  log("exit");
}

main().catch(async (error) => {
  log("fatal", { error: String(error) });
  await prisma.$disconnect().catch(() => undefined);
  process.exit(1);
});
