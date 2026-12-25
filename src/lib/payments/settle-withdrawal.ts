import {
  checkCinetPayTransfer,
  cinetPayAccepted,
  cinetPayRefused,
  isCinetPayConfigured,
  type CinetPayCheck,
} from "@/lib/payments/cinetpay";
import { revertUnsentWithdrawal } from "@/lib/payments/revert-withdrawal";
import { prisma } from "@/lib/prisma";

/** Laisse à CinetPay le temps de recevoir le transfert, puis espace les relectures. */
const RECHECK_AFTER_MS = 60_000;

/** Applique le statut relu chez CinetPay au retrait encore en attente. */
export async function applyCinetPayTransfer(check: CinetPayCheck) {
  const merchantId = check.merchantTransactionId;
  if (!merchantId) return;
  const withdrawal = await prisma.withdrawal.findFirst({
    where: { id: { startsWith: merchantId }, status: "PENDING" },
  });
  if (!withdrawal || withdrawal.id.slice(0, 30) !== merchantId) return;
  if (cinetPayAccepted(check)) {
    await prisma.withdrawal.updateMany({
      where: { id: withdrawal.id, status: "PENDING" },
      data: { status: "PAID", paidAt: new Date() },
    });
  } else if (cinetPayRefused(check)) {
    await revertUnsentWithdrawal(withdrawal.id);
  }
}

/** Secours si la notification CinetPay se perd : relit les retraits en attente. */
export async function reconcilePendingWithdrawals(
  options: { userId?: string; limit?: number } = {},
) {
  const result = { checked: 0, failed: 0 };
  if (!isCinetPayConfigured()) return result;
  const rows = await prisma.withdrawal.findMany({
    where: {
      status: "PENDING",
      updatedAt: { lt: new Date(Date.now() - RECHECK_AFTER_MS) },
      ...(options.userId ? { userId: options.userId } : {}),
    },
    orderBy: { updatedAt: "asc" },
    take: options.limit ?? 20,
    select: { id: true },
  });
  for (const { id } of rows) {
    // Réservé avant l'appel : deux passages ne relisent pas le même retrait.
    const claimed = await prisma.withdrawal.updateMany({
      where: {
        id,
        status: "PENDING",
        updatedAt: { lt: new Date(Date.now() - RECHECK_AFTER_MS) },
      },
      data: { updatedAt: new Date() },
    });
    if (claimed.count === 0) continue;
    result.checked += 1;
    try {
      await applyCinetPayTransfer(await checkCinetPayTransfer(id.slice(0, 30)));
    } catch (error) {
      // Transfert inconnu ou CinetPay injoignable : on ne rembourse rien à l'aveugle.
      result.failed += 1;
      console.error("[cinetpay-withdrawal-recheck]", id, error);
    }
  }
  return result;
}
