/**
 * Worker des vidéos produit (rendu MP4 avec ffmpeg) et du mixage musique +
 * vidéo de l'éditeur (table video_mix, src/lib/video-mix).
 *
 *   pm2 start "pnpm exec tsx scripts/media-worker.mts" --name shipshop-media
 *
 * - réveillé tout de suite par Postgres (LISTEN media_job) quand un rendu
 *   est demandé, et relit la file toutes les 5 s en secours ;
 * - `cancel:<id>` sur le même canal : le rendu en cours est arrêté
 *   (processus ffmpeg tué) ; vérification en base toutes les 2 s en secours ;
 * - MEDIA_WORKER_CONCURRENCY rendus en même temps (1 par défaut) ;
 * - ordre : passes des textes (article publié, puis faites d'avance pendant
 *   la saisie), mixages musique (publiés d'abord), puis vidéos de base ;
 * - voie rapide (MEDIA_WORKER_FAST_LANE=1 par défaut, 0 pour l'enlever) :
 *   une place de plus réservée aux travaux courts (textes, mixages), pour
 *   qu'une publication n'attende jamais derrière la longue vidéo de base
 *   d'un autre vendeur ;
 * - priorité basse : le site reste fluide pendant un rendu ;
 * - ménage toutes les 30 min (brouillons de plus de 24 h, vidéos remplacées).
 *
 * `--once` : traite la file jusqu'à ce qu'elle soit vide, puis s'arrête (test).
 */
import "dotenv/config";
import os from "os";
import pg from "pg";

import { prisma } from "../src/lib/prisma";
import { MEDIA_JOB_CHANNEL } from "../src/lib/product-video/jobs.server";
import {
  claimNextJob,
  failJob,
  jobStatus,
  purgeMediaJobs,
  runJob,
} from "../src/lib/product-video/worker.server";
import {
  claimNextMix,
  failMix,
  mixStatus,
  purgeVideoMixes,
  runMix,
} from "../src/lib/video-mix/worker.server";

const CONCURRENCY = Math.max(1, Math.min(4, Number(process.env.MEDIA_WORKER_CONCURRENCY) || 1));
const FAST_LANE = process.env.MEDIA_WORKER_FAST_LANE === "0" ? 0 : 1;
const POLL_MS = 5_000;
const CANCEL_CHECK_MS = 2_000;
const PURGE_MS = 30 * 60_000;
const once = process.argv.includes("--once");

const running = new Map<string, AbortController>();
const waiters = new Set<() => void>();
let stopping = false;

function wakeAll() {
  for (const wake of waiters) wake();
  waiters.clear();
}

function sleep(ms: number) {
  return new Promise<void>((resolve) => {
    const done = () => {
      clearTimeout(timer);
      waiters.delete(done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    waiters.add(done);
  });
}

/** Un travail de l'une des deux files (vidéo photo, mixage musique). */
type Task = {
  id: string;
  label: string;
  attempts: number;
  run: (signal: AbortSignal) => Promise<{ ms: number }>;
  fail: (error: unknown) => Promise<{ retry: boolean }>;
  status: () => Promise<string | null>;
};

type Lane = "all" | "fast";

function jobTask(job: NonNullable<Awaited<ReturnType<typeof claimNextJob>>>): Task {
  return {
    id: job.id,
    label: job.kind,
    attempts: job.attempts,
    run: (signal) => runJob(job, signal),
    fail: (error) => failJob(job, error),
    status: () => jobStatus(job.id),
  };
}

/**
 * Travaux courts d'abord (textes, mixages) ; les vidéos de base (longues)
 * seulement sur les places normales, jamais sur la voie rapide.
 */
async function nextTask(lane: Lane): Promise<Task | null> {
  const text = await claimNextJob({ textOnly: true });
  if (text) return jobTask(text);
  const mix = await claimNextMix();
  if (mix) {
    return {
      id: mix.id,
      label: "MIX",
      attempts: mix.attempts,
      run: (signal) => runMix(mix, signal),
      fail: (error) => failMix(mix, error),
      status: () => mixStatus(mix.id),
    };
  }
  if (lane === "fast") return null;
  const job = await claimNextJob();
  return job ? jobTask(job) : null;
}

async function slot(n: number | string, lane: Lane = "all") {
  while (!stopping) {
    let task: Task | null = null;
    try {
      task = await nextTask(lane);
    } catch (error) {
      console.error(`[media-worker] file illisible`, error);
    }
    if (!task) {
      if (once) return;
      await sleep(POLL_MS);
      continue;
    }
    const current = task;
    const controller = new AbortController();
    running.set(current.id, controller);
    const check = setInterval(() => {
      void current
        .status()
        .then((status) => {
          if (status !== "RUNNING") controller.abort();
        })
        .catch(() => undefined);
    }, CANCEL_CHECK_MS);
    console.log(`[media-worker:${n}] ${current.label} ${current.id} (essai ${current.attempts})`);
    try {
      const result = await current.run(controller.signal);
      console.log(`[media-worker:${n}] ${current.label} ${current.id} prêt en ${(result.ms / 1000).toFixed(1)} s`);
    } catch (error) {
      const status = await current.status().catch(() => null);
      if (status === "CANCELLED" || status === null) {
        console.log(`[media-worker:${n}] ${current.label} ${current.id} annulé`);
      } else {
        const { retry } = await current.fail(error);
        console.error(
          `[media-worker:${n}] ${current.label} ${current.id} échec${retry ? " (nouvel essai)" : ""} :`,
          error instanceof Error ? error.message : error,
        );
      }
    } finally {
      clearInterval(check);
      running.delete(current.id);
    }
  }
}

let listener: pg.Client | null = null;

async function listen() {
  if (stopping) return;
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
  const retry = () => {
    if (listener !== client) return;
    listener = null;
    client.end().catch(() => undefined);
    if (!stopping) setTimeout(() => void listen(), 5_000);
  };
  listener = client;
  client.on("notification", (message) => {
    const payload = message.payload ?? "";
    if (payload.startsWith("cancel:")) {
      running.get(payload.slice("cancel:".length))?.abort();
    } else {
      wakeAll();
    }
  });
  client.on("error", (error) => {
    console.error("[media-worker] écoute Postgres coupée", error.message);
    retry();
  });
  client.on("end", retry);
  try {
    await client.connect();
    await client.query(`LISTEN ${MEDIA_JOB_CHANNEL}`);
  } catch (error) {
    console.error("[media-worker] écoute Postgres impossible", error instanceof Error ? error.message : error);
    retry();
  }
}

async function purge() {
  try {
    const result = await purgeMediaJobs();
    if (result.purged || result.requeued) console.log("[media-worker] ménage", JSON.stringify(result));
    const mixes = await purgeVideoMixes();
    if (mixes.purged || mixes.requeued) console.log("[media-worker] ménage mixages", JSON.stringify(mixes));
  } catch (error) {
    console.error("[media-worker] ménage impossible", error);
  }
}

async function main() {
  try {
    os.setPriority(os.constants.priority.PRIORITY_BELOW_NORMAL);
  } catch {
    // priorité inchangée
  }
  console.log(
    `[media-worker] démarrage, ${CONCURRENCY} rendu(s) à la fois${FAST_LANE ? " + voie rapide" : ""}${once ? " (once)" : ""}`,
  );
  if (!once) {
    await listen();
    await purge();
  }
  const purgeTimer = once ? null : setInterval(() => void purge(), PURGE_MS);
  await Promise.all([
    ...Array.from({ length: CONCURRENCY }, (_, i) => slot(i + 1)),
    ...(FAST_LANE ? [slot("rapide", "fast")] : []),
  ]);
  if (purgeTimer) clearInterval(purgeTimer);
  const client = listener;
  listener = null;
  await client?.end().catch(() => undefined);
  await prisma.$disconnect().catch(() => undefined);
  console.log("[media-worker] arrêt");
  process.exit(0);
}

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    if (stopping) return;
    stopping = true;
    wakeAll();
    // Rendus en cours : remis dans la file pour le prochain démarrage.
    const ids = [...running.keys()];
    for (const controller of running.values()) controller.abort();
    void Promise.all([
      prisma.mediaJob.updateMany({ where: { id: { in: ids }, status: "RUNNING" }, data: { status: "QUEUED" } }),
      prisma.videoMix.updateMany({ where: { id: { in: ids }, status: "RUNNING" }, data: { status: "QUEUED" } }),
    ])
      .catch(() => undefined)
      .finally(() => setTimeout(() => process.exit(0), 500));
  });
}

void main();
