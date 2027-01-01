import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { runCessionJob } from "@/lib/delivery/cession";
import { runLossJob } from "@/lib/delivery/loss";
import { runCourierRetryJob } from "@/lib/delivery/courier-retry-job";
import { purgeOldLocations } from "@/lib/delivery/service";
import { checkPushReceipts, processDueJobs } from "@/lib/notify/engine";
import { runRefundDueJob } from "@/lib/shipdeal-preorder/refund-due-job";
import { runBoostJob } from "@/lib/boost/job";
import { runSupervisionJob } from "@/lib/supervision/job";
import { reconcilePendingWithdrawals } from "@/lib/payments/settle-withdrawal";
import { runLotJob } from "@/lib/lots/lots.server";
import { runEventPassJob } from "@/lib/events/live.server";

function authorized(req: Request) {
  const secret = process.env.NOTIFY_WORKER_SECRET?.trim();
  if (!secret || secret.length < 16) return false;
  const given = req.headers.get("x-notify-secret")?.trim() ?? "";
  const a = Buffer.from(given);
  const b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Secours pour un cron externe si le worker dédié (scripts/notify-worker.mts)
 * n'est pas lancé. Protégé par NOTIFY_WORKER_SECRET (en-tête x-notify-secret).
 */
export async function POST(req: Request) {
  if (!authorized(req)) {
    return NextResponse.json({ error: "Non autorisé" }, { status: 401 });
  }
  const jobs = await processDueJobs({ limit: 300 });
  const receipts = await checkPushReceipts().catch((error) => ({
    error: error instanceof Error ? error.message : "receipts",
  }));
  const url = new URL(req.url);
  const purged = url.searchParams.get("purge") === "1" ? await purgeOldLocations() : null;
  // Remboursements en attente de l'argent du vendeur (précommandes, après remise)
  const refundsDue = await runRefundDueJob().catch((error) => ({
    error: error instanceof Error ? error.message : "refunds_due",
  }));
  // Colis non retirés à temps : rappel et propositions sans réponse
  const cession = await runCessionJob().catch((error) => ({
    error: error instanceof Error ? error.message : "cession",
  }));
  // Colis perdus : débit de la société après 24 h, rachat ou remboursement
  const losses = await runLossJob().catch((error) => ({
    error: error instanceof Error ? error.message : "losses",
  }));
  // Supervision : retards, plaintes sans réponse, transferts jamais scannés
  const supervision = await runSupervisionJob().catch((error) => ({
    error: error instanceof Error ? error.message : "supervision",
  }));
  // Commandes payées toujours sans livreur : nouvelle recherche
  const courierRetry = await runCourierRetryJob().catch((error) => ({
    error: error instanceof Error ? error.message : "courier_retry",
  }));
  // ShipBoost : statuts, attribution, alertes, rapports
  const boost = await runBoostJob().catch((error) => ({
    error: error instanceof Error ? error.message : "shipboost",
  }));
  // Retraits dont la notification CinetPay n'est pas arrivée
  const withdrawals = await reconcilePendingWithdrawals().catch((error) => ({
    error: error instanceof Error ? error.message : "withdrawals",
  }));
  // Lots : péremptions retirées de la vente, alertes avant péremption
  const lots = await runLotJob().catch((error) => ({
    error: error instanceof Error ? error.message : "lots",
  }));
  // Directs annulés ou jamais diffusés : forfaits prolongés d'un jour
  const passes = await runEventPassJob().catch((error) => ({
    error: error instanceof Error ? error.message : "live_passes",
  }));
  return NextResponse.json({ jobs, receipts, purged, refundsDue, cession, losses, supervision, courierRetry, boost, withdrawals, lots, passes });
}
