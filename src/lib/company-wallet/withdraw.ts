/** Retrait du portefeuille d'un partenaire vers Mobile Money. */
import { authorizeSpend } from "@/lib/security/wallet-pin/spend";
import { balanceIn, lockCompany } from "@/lib/company-wallet/ledger";
import { lossReserved } from "@/lib/delivery/loss";
import type { AppCurrency } from "@/lib/money";
import { CinetPayPayoutUnknownError, isCinetPayConfigured } from "@/lib/payments/cinetpay";
import { assertPaymentRail, PaymentRailUnavailableError } from "@/lib/payments/rail-guard";
import { logSecurityEvent } from "@/lib/security/security-events";
import { sendCinetPayPayout } from "@/lib/payments/cinetpay-transfer";
import type { RailProvider } from "@/lib/payments/provider";
import {
  beginIdempotentInTx,
  completeIdempotentInTx,
  findIdempotentOp,
  fingerprintPayload,
  isUniqueConflict,
  replayIfComplete,
} from "@/lib/payments/idempotent-op";
import { revertUnsentWithdrawal } from "@/lib/payments/revert-withdrawal";
import { PeopleError } from "@/lib/people/partners";
import {
  getPlatformFeeSettings,
  minCashMoveCents,
  minCashMoveLabel,
  splitCashMoveFee,
  withdrawalFeeCents,
} from "@/lib/platform-fees";
import { creditTreasury } from "@/lib/platform-ledger";
import { prisma } from "@/lib/prisma";

export type CompanyWithdrawInput = {
  companyId: string;
  userId: string;
  amountCents: number;
  currency: AppCurrency;
  provider: RailProvider;
  phone: string;
  key: string;
};

/**
 * Retrait vers Mobile Money : mêmes frais, même minimum et même opérateur que
 * le retrait d'un livreur. `payout` part après la réponse (argent réel).
 */
export async function withdrawFromCompany(input: CompanyWithdrawInput) {
  const { companyId, userId, amountCents, currency, provider, key } = input;
  const phone = input.phone.trim();
  const requestHash = fingerprintPayload({ companyId, amountCents, currency, provider, phone });
  const known = await findIdempotentOp({ userId, scope: "WITHDRAW", key });
  let prior: ReturnType<typeof replayIfComplete>;
  try {
    prior = replayIfComplete(known, requestHash);
  } catch (error) {
    // Clé déjà utilisée, ou même retrait encore en cours.
    throw new PeopleError(error instanceof Error ? error.message : "Retrait en cours", 409, "IN_PROGRESS");
  }
  if (prior) return { status: prior.httpStatus, body: prior.response, payout: null };

  try {
    assertPaymentRail();
  } catch (error) {
    if (!(error instanceof PaymentRailUnavailableError)) throw error;
    throw new PeopleError(error.message, 503, "PAYMENTS_UNAVAILABLE");
  }
  if (amountCents < minCashMoveCents(currency)) {
    throw new PeopleError(minCashMoveLabel(currency), 400, "MINIMUM");
  }
  const settings = await getPlatformFeeSettings();
  const feeBps = settings.withdrawFeeBps;
  const providerBps = settings.withdrawCinetPayBps;
  const fee = withdrawalFeeCents(amountCents, "COURIER", feeBps);
  const split = splitCashMoveFee(amountCents, feeBps, providerBps);
  const live = isCinetPayConfigured();

  try {
    const done = await prisma.$transaction(async (tx) => {
      const began = await beginIdempotentInTx(tx, { userId, scope: "WITHDRAW", key, requestHash });
      if (began.replayed) return { replay: began.replay };
      await authorizeSpend(tx, userId, currency, amountCents);
      await lockCompany(tx, companyId);
      // L'argent dû sur un colis perdu ne peut pas être retiré avant le débit.
      if ((await balanceIn(tx, companyId, currency)) - (await lossReserved(tx, companyId, currency)) < amountCents) {
        throw new PeopleError("Solde de la société insuffisant", 400, "INSUFFICIENT");
      }
      const withdrawal = await tx.withdrawal.create({
        data: {
          userId,
          companyId,
          bucket: "COURIER",
          currency,
          grossCents: amountCents,
          feeCents: fee,
          netCents: amountCents - fee,
          status: live ? "PENDING" : "PAID",
          provider,
          phone,
          paidAt: live ? null : new Date(),
          clientIdempotencyKey: key,
        },
      });
      await tx.courierCompanyEntry.create({
        data: {
          companyId,
          kind: "WITHDRAWAL",
          amountCents: -amountCents,
          currency,
          withdrawalId: withdrawal.id,
        },
      });
      if (fee > 0) {
        await creditTreasury(tx, {
          amountCents: split.netAmountCents,
          currency,
          kind: "WITHDRAWAL",
          withdrawalId: withdrawal.id,
          actorUserId: userId,
          grossFeeCents: split.grossFeeCents,
          providerCostCents: split.providerCostCents,
          feeBpsSnapshot: feeBps,
          providerBpsSnapshot: providerBps,
        });
      }
      const body = {
        withdrawal: {
          id: withdrawal.id,
          status: withdrawal.status,
          grossCents: withdrawal.grossCents,
          feeCents: withdrawal.feeCents,
          netCents: withdrawal.netCents,
          currency,
        },
      };
      await completeIdempotentInTx(tx, {
        userId,
        scope: "WITHDRAW",
        key,
        httpStatus: 200,
        response: body,
      });
      return { body };
    });
    if ("replay" in done && done.replay) {
      return { status: done.replay.httpStatus, body: done.replay.response, payout: null };
    }
    const body = done.body!;
    const payout = live
      ? () => payOut({ id: body.withdrawal.id, netCents: amountCents - fee, currency, phone, provider, companyId })
      : null;
    return { status: 200, body, payout };
  } catch (error) {
    if (!isUniqueConflict(error)) throw error;
    const row = await findIdempotentOp({ userId, scope: "WITHDRAW", key });
    if (row?.status === "COMPLETED" && row.response) {
      return { status: row.httpStatus || 200, body: row.response, payout: null };
    }
    throw new PeopleError("Un retrait est déjà en cours", 409, "IN_PROGRESS");
  }
}

async function payOut(input: {
  id: string;
  netCents: number;
  currency: AppCurrency;
  phone: string;
  provider: RailProvider;
  companyId: string;
}) {
  try {
    const company = await prisma.courierCompany.findUnique({
      where: { id: input.companyId },
      select: { legalName: true },
    });
    await sendCinetPayPayout({
      withdrawalId: input.id,
      amountCents: input.netCents,
      currency: input.currency,
      phone: input.phone,
      provider: input.provider,
      customerName: company?.legalName ?? "Partenaire",
    });
  } catch (error) {
    console.error("[company-payout]", input.id, error);
    if (error instanceof CinetPayPayoutUnknownError) {
      // Reste PENDING : la revérification tranche, ou l'équipe.
      logSecurityEvent({
        type: "payout_outcome_unknown",
        severity: "high",
        detail: { withdrawalId: input.id, companyId: input.companyId },
      });
      return;
    }
    try {
      await revertUnsentWithdrawal(input.id);
    } catch (revertError) {
      console.error("[company-payout-revert]", input.id, revertError);
    }
  }
}
