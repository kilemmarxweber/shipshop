/**
 * Tâche périodique : relance les remboursements en attente de l'argent du
 * vendeur (avance de précommande, remboursements après remise décidés par
 * l'équipe Kwetu Shop, transport de colis annulés). Lancée par le worker de notifications
 * (scripts/notify-worker.mts, toutes les 5 min) et par /api/notify/tick.
 *
 * Chaque précommande est traitée dans sa propre transaction : un échec
 * n'empêche pas les suivantes. Les notifications partent après validation.
 */
import { runOrderRefundJob } from "@/lib/order-refund";
import { prisma, withDbRetry } from "@/lib/prisma";
import { runTransportRefundJob } from "@/lib/shipments/money";
import { sendPreorderNotices, type PreorderNotice } from "./notify";
import { settleDueRefund } from "./service";

export async function runRefundDueJob(
  opts: { limit?: number; now?: Date; shopIds?: string[] } = {},
) {
  const now = opts.now ?? new Date();
  const due = await withDbRetry(() =>
    prisma.shipDeal.findMany({
      where: {
        mode: "PREORDER",
        refundDueAt: { not: null },
        stage: { in: ["CANCELLED", "UNAVAILABLE"] },
        ...(opts.shopIds ? { shopId: { in: opts.shopIds } } : {}),
      },
      // les plus anciens d'abord : un vendeur qui recharge rembourse dans l'ordre
      orderBy: { refundDueAt: "asc" },
      take: opts.limit ?? 100,
      select: { id: true },
    }),
  );
  const summary = { checked: due.length, refunded: 0, suspended: 0, waiting: 0, failed: 0 };
  const notices: PreorderNotice[] = [];
  for (const row of due) {
    try {
      const result = await prisma.$transaction(
        (tx) => settleDueRefund(tx, { dealId: row.id, now }),
        { timeout: 20_000 },
      );
      if (result.status === "refunded") summary.refunded += 1;
      else if (result.status === "suspended") summary.suspended += 1;
      else if (result.status === "waiting") summary.waiting += 1;
      notices.push(...result.notices);
    } catch (error) {
      summary.failed += 1;
      console.error("[shipdeal-preorder] refund due", row.id, error);
    }
  }
  if (notices.length) await sendPreorderNotices(notices);
  const orders = await runOrderRefundJob({ limit: opts.limit, now, shopIds: opts.shopIds });
  const transports = await runTransportRefundJob({ limit: opts.limit, now, shopIds: opts.shopIds });
  return { ...summary, orders, transports };
}
