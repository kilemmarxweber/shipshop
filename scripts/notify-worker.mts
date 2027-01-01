/**
 * Worker du moteur de notifications (push Android / iOS).
 *
 *   pm2 start "pnpm exec tsx scripts/notify-worker.mts" --name shipshop-notify
 *
 * - traite la file `notification_job` toutes les 3 s (SKIP LOCKED : on peut
 *   lancer plusieurs workers sans doublon) ;
 * - lit les reçus Expo toutes les 5 min (ticket ≠ livraison) ;
 * - purge les positions GPS au-delà de DELIVERY_GPS_RETENTION_DAYS, 1 fois/heure ;
 * - relance les remboursements de précommande en attente (avance vendeur à
 *   rendre, délai puis suspension), toutes les 5 min ;
 * - cherche à nouveau un livreur pour les commandes payées qui n'en ont pas,
 *   toutes les 2 min ;
 * - relit chez CinetPay les retraits restés en attente, toutes les 2 min.
 *
 * `--once` : un seul passage puis sortie (test, cron).
 */
import "dotenv/config";
import { runCessionJob } from "../src/lib/delivery/cession";
import { runLossJob } from "../src/lib/delivery/loss";
import { runCourierRetryJob } from "../src/lib/delivery/courier-retry-job";
import { purgeOldLocations } from "../src/lib/delivery/service";
import { checkPushReceipts, processDueJobs } from "../src/lib/notify/engine";
import { runRefundDueJob } from "../src/lib/shipdeal-preorder/refund-due-job";
import { runBoostJob } from "../src/lib/boost/job";
import { runSupervisionJob } from "../src/lib/supervision/job";
import { reconcilePendingWithdrawals } from "../src/lib/payments/settle-withdrawal";
import { runLotJob } from "../src/lib/lots/lots.server";
import { runEventPassJob } from "../src/lib/events/live.server";

const JOB_INTERVAL_MS = 3_000;
const RECEIPT_INTERVAL_MS = 5 * 60_000;
const PURGE_INTERVAL_MS = 60 * 60_000;
const REFUND_DUE_INTERVAL_MS = 5 * 60_000;
const COURIER_RETRY_INTERVAL_MS = 2 * 60_000;
/** ShipBoost : statuts, attribution, alertes, rapports, archivage. */
const BOOST_INTERVAL_MS = 60_000;
/** Lots : péremptions (retrait de la vente) et alertes 30 jours avant. */
const LOT_INTERVAL_MS = 10 * 60_000;

let stopping = false;
let lastReceipts = 0;
let lastPurge = 0;
let lastRefundDue = 0;
let lastCourierRetry = 0;
let lastBoost = 0;
let lastLots = 0;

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
  if (now - lastRefundDue > REFUND_DUE_INTERVAL_MS) {
    lastRefundDue = now;
    const due = await runRefundDueJob();
    if (due.checked || due.orders.checked) console.log("[notify-worker] refunds due", JSON.stringify(due));
  }
  if (now - lastCourierRetry > COURIER_RETRY_INTERVAL_MS) {
    lastCourierRetry = now;
    const cession = await runCessionJob();
    if (cession.reminded || cession.expired) console.log("[notify-worker] cession", JSON.stringify(cession));
    const losses = await runLossJob();
    if (losses.replaced || losses.refunded || losses.invoiced) console.log("[notify-worker] losses", JSON.stringify(losses));
    const supervision = await runSupervisionJob();
    if (supervision.late || supervision.escalated || supervision.transfers) {
      console.log("[notify-worker] supervision", JSON.stringify(supervision));
    }
    const retry = await runCourierRetryJob();
    if (retry.checked) console.log("[notify-worker] courier retry", JSON.stringify(retry));
    const withdrawals = await reconcilePendingWithdrawals();
    if (withdrawals.checked) console.log("[notify-worker] withdrawals", JSON.stringify(withdrawals));
  }
  if (now - lastBoost > BOOST_INTERVAL_MS) {
    lastBoost = now;
    try {
      const boost = await runBoostJob();
      const busy =
        boost.orders.attributed ||
        boost.alerts.sent ||
        boost.reports.generated ||
        Object.values(boost.statuses).some(Boolean);
      if (busy) console.log("[notify-worker] shipboost", JSON.stringify(boost));
    } catch (error) {
      console.error("[notify-worker] shipboost failed", error);
    }
  }
  if (now - lastLots > LOT_INTERVAL_MS) {
    lastLots = now;
    try {
      const lots = await runLotJob();
      if (lots.expired || lots.soon) console.log("[notify-worker] lots", JSON.stringify(lots));
    } catch (error) {
      console.error("[notify-worker] lots failed", error);
    }
    try {
      const passes = await runEventPassJob();
      if (passes.missed || passes.shared) console.log("[notify-worker] forfaits direct", JSON.stringify(passes));
    } catch (error) {
      console.error("[notify-worker] forfaits direct failed", error);
    }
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
