import type { Prisma, Withdrawal } from "@/generated/prisma/client";
import { parseCurrency, walletCents } from "@/lib/money";
import { debitTreasury } from "@/lib/platform-ledger";
import { prisma } from "@/lib/prisma";
import { applyBucketDelta } from "@/lib/wallet-buckets";

/** Retrait d'un partenaire : l'argent revient au portefeuille de la société. */
async function revertCompanyWithdrawal(
  tx: Prisma.TransactionClient,
  withdrawal: Withdrawal & { companyId: string },
) {
  // Réponse de l'opérateur et échec d'envoi en même temps : un seul passe.
  const claimed = await tx.withdrawal.updateMany({
    where: { id: withdrawal.id, status: "PENDING" },
    data: { status: "FAILED" },
  });
  if (claimed.count === 0) return;
  await tx.courierCompanyEntry.create({
    data: {
      companyId: withdrawal.companyId,
      kind: "WITHDRAWAL_REVERSAL",
      amountCents: withdrawal.grossCents,
      currency: withdrawal.currency,
      withdrawalId: withdrawal.id,
    },
  });
  // Frais rendus : exactement ce que la trésorerie avait encaissé.
  const fee = await tx.platformFee.findFirst({
    where: { withdrawalId: withdrawal.id, reversedAt: null },
  });
  if (!fee) return;
  await tx.platformFee.update({ where: { id: fee.id }, data: { reversedAt: new Date() } });
  await debitTreasury(tx, {
    amountCents: fee.amountCents,
    currency: parseCurrency(withdrawal.currency),
    actorUserId: withdrawal.userId,
    action: "WITHDRAWAL_REVERSAL",
    detail: { withdrawalId: withdrawal.id, companyId: withdrawal.companyId },
  });
}

/** CinetPay n’a pas accepté le transfert : le pot est recrédité. */
export async function revertUnsentWithdrawal(withdrawalId: string) {
  await prisma.$transaction(async (tx) => {
    const withdrawal = await tx.withdrawal.findUnique({
      where: { id: withdrawalId },
    });
    if (!withdrawal || withdrawal.status !== "PENDING") return;
    if (withdrawal.companyId) {
      await revertCompanyWithdrawal(tx, { ...withdrawal, companyId: withdrawal.companyId });
      return;
    }
    // Verrou sur le portefeuille avant de le relire, puis un seul passe :
    // la notification et la revérification peuvent arriver en même temps.
    const locked = await tx.wallet.updateMany({
      where: { userId: withdrawal.userId },
      data: { updatedAt: new Date() },
    });
    if (locked.count === 0) return;
    const claimed = await tx.withdrawal.updateMany({
      where: { id: withdrawal.id, status: "PENDING" },
      data: { status: "FAILED" },
    });
    if (claimed.count === 0) return;
    const wallet = await tx.wallet.findUniqueOrThrow({
      where: { userId: withdrawal.userId },
    });
    const currency = parseCurrency(withdrawal.currency);
    const bucket = withdrawal.bucket as "BUYER" | "VENDOR" | "COURIER";
    const patch = applyBucketDelta(
      wallet,
      currency,
      withdrawal.grossCents,
      bucket,
    );
    await tx.wallet.update({
      where: { id: wallet.id },
      data: patch,
    });
    if (withdrawal.feeCents > 0) {
      await debitTreasury(tx, {
        amountCents: withdrawal.feeCents,
        currency,
        actorUserId: withdrawal.userId,
        action: "WITHDRAWAL_REVERSAL",
        detail: { withdrawalId: withdrawal.id },
      });
    }
    const total = walletCents({ ...wallet, ...patch }, currency);
    await tx.walletTransaction.updateMany({
      where: {
        walletId: wallet.id,
        type: "WITHDRAWAL",
        reference: `WD-${withdrawal.id.slice(0, 8)}`,
      },
      data: {
        status: "FAILED",
        balanceAfterCents: total,
      },
    });
  });
}
