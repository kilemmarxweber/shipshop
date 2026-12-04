/**
 * Worker du moteur de notifications (push Android / iOS).
 *
 *   pm2 start "pnpm exec tsx scripts/notify-worker.mts" --name shipshop-notify
 *
 * - traite la file `notification_job` toutes les 3 s (SKIP LOCKED : on peut
 *   lancer plusieurs workers sans doublon) ;
 * - lit les reçus Expo toutes les 5 min (ticket ≠ livraison) ;
 * - purge les positions GPS au-delà de DELIVERY_GPS_RETENTION_DAYS, 1 fois/heure.
 *
 * `--once` : un seul passage puis sortie (test, cron).
 */
import "dotenv/config";
import { purgeOldLocations } from "../src/lib/delivery/service";
import { checkPushReceipts, processDueJobs } from "../src/lib/notify/engine";

const JOB_INTERVAL_MS = 3_000;
const RECEIPT_INTERVAL_MS = 5 * 60_000;
const PURGE_INTERVAL_MS = 60 * 60_000;

let stopping = false;
let lastReceipts = 0;
let lastPurge = 0;

async function tick() {
  const now = Date.now();
  const jobs = await processDueJobs({
    limit: Number(process.env.NOTIFY_WORKER_BATCH) || 200,
  });
  if (jobs.claimed) console.log("[notify-worker] jobs", JSON.stringify(jobs));
  if (now - lastReceipts > RECEIPT_INTERVAL_MS) {
    lastReceipts = now;
    const receipts = await checkPushReceipts();
    if (receipts.checked) console.log("[notify-worker] receipts", JSON.stringify(receipts));
  }
  if (now - lastPurge > PURGE_INTERVAL_MS) {
    lastPurge = now;
    const purged = await purgeOldLocations();
    if (purged) console.log("[notify-worker] gps purged", purged);
  }
}

async function main() {
  const once = process.argv.includes("--once");
  console.log(`[notify-worker] start${once ? " (once)" : ""}`);
  do {
    try {
      await tick();
    } catch (error) {
      console.error("[notify-worker] tick failed", error);
    }
    if (once) break;
    await new Promise((resolve) => setTimeout(resolve, JOB_INTERVAL_MS));
  } while (!stopping);
  console.log("[notify-worker] stopped");
  process.exit(0);
}

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    stopping = true;
  });
}

void main();
