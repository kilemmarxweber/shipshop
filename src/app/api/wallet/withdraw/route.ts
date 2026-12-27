import { authorizeSpend } from "@/lib/security/wallet-pin/spend";
import { withWalletPin } from "@/lib/security/wallet-pin/guard";
import { parseCurrency, walletCents } from "@/lib/money";
import { CinetPayPayoutUnknownError, isCinetPayConfigured } from "@/lib/payments/cinetpay";
import { assertPaymentRail } from "@/lib/payments/rail-guard";
import { logSecurityEvent } from "@/lib/security/security-events";
import { refusePendingPasswordChange } from "@/lib/security/money-access";
import { sendCinetPayPayout } from "@/lib/payments/cinetpay-transfer";
import {
    beginIdempotentInTx,
    completeIdempotentInTx,
    findIdempotentOp,
    fingerprintPayload,
    isUniqueConflict,
    replayIfComplete,
} from "@/lib/payments/idempotent-op";
import { idempotencyFrom } from "@/lib/payments/ledger";
import { revertUnsentWithdrawal } from "@/lib/payments/revert-withdrawal";
import {
    getPlatformFeeSettings,
    MIN_CASH_MOVE_CENTS,
    minCashMoveCents,
    minCashMoveLabel,
    splitCashMoveFee,
    withdrawalFeeCents,
} from "@/lib/platform-fees";
import { creditTreasury } from "@/lib/platform-ledger";
import { prisma } from "@/lib/prisma";
import { getOrCreateWallet, getSession } from "@/lib/session";
import { refundDueBlockMessage } from "@/lib/shipdeal-preorder/refund-due";
import { applyBucketDelta, getBucketCents } from "@/lib/wallet-buckets";
import { after, NextResponse } from "next/server";
import { z, ZodError } from "zod";

const schema = z.object({
  bucket: z.enum(["BUYER", "VENDOR", "COURIER"]),
  amountCents: z.number().int().min(MIN_CASH_MOVE_CENTS, "Minimum 5"),
  currency: z.enum(["USD", "CDF", "KW"]).optional(),
  provider: z.enum(["MPESA", "ORANGE", "AIRTEL"]),
  phone: z.string().min(8).max(40),
  /** WITHDRAW = mon numéro ; TRANSFER_EXTERNAL = autre numéro via CinetPay. */
  purpose: z.enum(["WITHDRAW", "TRANSFER_EXTERNAL"]).optional(),
  idempotencyKey: z.string().min(8).max(128).optional(),
});

async function handlePOST(req: Request) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }

  const pending = await refusePendingPasswordChange(session.user.id);
  if (pending) return pending;

  // Avance de précommande à rendre : le solde sert d'abord à rembourser l'acheteur.
  const refundDue = await refundDueBlockMessage(prisma, session.user.id);
  if (refundDue) {
    return NextResponse.json({ error: refundDue, code: "REFUND_DUE" }, { status: 409 });
  }

  let key = "";
  try {
    const body = schema.parse(await req.json());
    key = idempotencyFrom(req, body.idempotencyKey);
    const currency = parseCurrency(body.currency);
    const purpose = body.purpose ?? "WITHDRAW";
    const requestHash = fingerprintPayload({
      bucket: body.bucket,
      amountCents: body.amountCents,
      currency,
      provider: body.provider,
      phone: body.phone.trim(),
      purpose,
    });

    const prior = replayIfComplete(
      await findIdempotentOp({
        userId: session.user.id,
        scope: "WITHDRAW",
        key,
      }),
      requestHash,
    );
    if (prior) {
      return NextResponse.json(prior.response, { status: prior.httpStatus });
    }

    assertPaymentRail();
    const wallet = await getOrCreateWallet(session.user.id);
    const available = getBucketCents(wallet, body.bucket, currency);
    if (body.amountCents > available) {
      return NextResponse.json(
        { error: "Solde de ce pot insuffisant" },
        { status: 400 },
      );
    }
    if (body.amountCents < minCashMoveCents(currency)) {
      return NextResponse.json(
        { error: minCashMoveLabel(currency) },
        { status: 400 },
      );
    }

    const settings = await getPlatformFeeSettings();
    const feeBps =
      purpose === "TRANSFER_EXTERNAL"
        ? settings.transferExternalFeeBps
        : settings.withdrawFeeBps;
    const providerBps =
      purpose === "TRANSFER_EXTERNAL"
        ? settings.transferExternalCinetPayBps
        : settings.withdrawCinetPayBps;
    const fee =
      purpose === "TRANSFER_EXTERNAL"
        ? Math.floor((body.amountCents * feeBps) / 10_000)
        : withdrawalFeeCents(body.amountCents, body.bucket, feeBps);
    const split = splitCashMoveFee(body.amountCents, feeBps, providerBps);
    // VENDOR withdraw fee = 0 → forcer split à 0 pour le ledger.
    const ledgerSplit =
      fee === 0
        ? {
            ...split,
            grossFeeCents: 0,
            providerCostCents: 0,
            netAmountCents: 0,
          }
        : split;
    const net = body.amountCents - fee;
    const livePayout = isCinetPayConfigured();
    const feeKind =
      purpose === "TRANSFER_EXTERNAL" ? "TRANSFER_EXTERNAL" : "WITHDRAWAL";

    const result = await prisma.$transaction(async (tx) => {
      const began = await beginIdempotentInTx(tx, {
        userId: session.user.id,
        scope: "WITHDRAW",
        key,
        requestHash,
      });
      if (began.replayed) return { replay: began.replay };

      const existingWd = await tx.withdrawal.findUnique({
        where: { clientIdempotencyKey: key },
      });
      if (existingWd) {
        if (existingWd.userId !== session.user.id) {
          throw new Error("Clé d’idempotence déjà utilisée");
        }
        const payload = { withdrawal: existingWd, replayed: true };
        await completeIdempotentInTx(tx, {
          userId: session.user.id,
          scope: "WITHDRAW",
          key,
          httpStatus: 200,
          response: payload,
        });
        return { payload };
      }

      await tx.wallet.update({
        where: { id: wallet.id },
        data: { updatedAt: new Date() },
        select: { id: true },
      });
      const locked = await tx.wallet.findUnique({ where: { id: wallet.id } });
      if (!locked) throw new Error("Portefeuille introuvable");
      if (getBucketCents(locked, body.bucket, currency) < body.amountCents) {
        throw new Error("Solde de ce pot insuffisant");
      }
      await authorizeSpend(tx, session.user.id, currency, body.amountCents);
      await tx.wallet.update({
        where: { id: locked.id },
        data: applyBucketDelta(
          locked,
          currency,
          -body.amountCents,
          body.bucket,
        ),
      });
      const withdrawal = await tx.withdrawal.create({
        data: {
          userId: session.user.id,
          bucket: body.bucket,
          currency,
          grossCents: body.amountCents,
          feeCents: fee,
          netCents: net,
          status: livePayout ? "PENDING" : "PAID",
          provider: body.provider,
          phone: body.phone.trim(),
          paidAt: livePayout ? null : new Date(),
          clientIdempotencyKey: key,
        },
      });
      await tx.walletTransaction.create({
        data: {
          walletId: locked.id,
          type: "WITHDRAWAL",
          amountCents: -body.amountCents,
          currency,
          balanceAfterCents: walletCents(locked, currency) - body.amountCents,
          provider: body.provider,
          phone: body.phone.trim(),
          status: "SUCCESS",
          reference: `WD-${withdrawal.id.slice(0, 8)}`,
          metadata: {
            bucket: body.bucket,
            fee,
            net,
            phone: body.phone.trim(),
            withdrawalId: withdrawal.id,
            idempotencyKey: key,
            purpose,
            feeKind,
            feeBps,
            providerBps,
            providerCostCents: ledgerSplit.providerCostCents,
            netPlatformCents: ledgerSplit.netAmountCents,
            rail: livePayout ? "CINETPAY" : "SIMULATED",
          },
        },
      });
      if (
        ledgerSplit.grossFeeCents > 0 ||
        ledgerSplit.providerCostCents > 0
      ) {
        await creditTreasury(tx, {
          amountCents: ledgerSplit.netAmountCents,
          currency,
          kind: feeKind,
          withdrawalId: withdrawal.id,
          actorUserId: session.user.id,
          grossFeeCents: ledgerSplit.grossFeeCents,
          providerCostCents: ledgerSplit.providerCostCents,
          feeBpsSnapshot: feeBps,
          providerBpsSnapshot: providerBps,
        });
      }
      const payload = { withdrawal, replayed: false, purpose, feeKind };
      await completeIdempotentInTx(tx, {
        userId: session.user.id,
        scope: "WITHDRAW",
        key,
        httpStatus: 200,
        response: payload,
      });
      return { payload };
    });

    if ("replay" in result && result.replay) {
      return NextResponse.json(result.replay.response, {
        status: result.replay.httpStatus,
      });
    }
    const payload = result.payload;
    if (
      livePayout &&
      payload &&
      "withdrawal" in payload &&
      payload.withdrawal
    ) {
      const withdrawal = payload.withdrawal;
      after(() => {
        void (async () => {
          try {
            const user = await prisma.user.findUnique({
              where: { id: session.user.id },
              select: { name: true, email: true },
            });
            await sendCinetPayPayout({
              withdrawalId: withdrawal.id,
              amountCents: net,
              currency,
              phone: body.phone.trim(),
              provider: body.provider,
              customerName: user?.name ?? "Client",
            });
          } catch (error) {
            console.error("[cinetpay-payout]", withdrawal.id, error);
            if (error instanceof CinetPayPayoutUnknownError) {
              // Reste PENDING : la revérification tranche, ou l'équipe.
              logSecurityEvent({
                type: "payout_outcome_unknown",
                severity: "high",
                userId: session.user.id,
                detail: { withdrawalId: withdrawal.id },
              });
              return;
            }
            try {
              await revertUnsentWithdrawal(withdrawal.id);
            } catch (revertError) {
              console.error(
                "[cinetpay-payout-revert]",
                withdrawal.id,
                revertError,
              );
            }
          }
        })();
      });
    }
    return NextResponse.json(payload);
  } catch (error) {
    if (isUniqueConflict(error) && key) {
      const row = await findIdempotentOp({
        userId: session.user.id,
        scope: "WITHDRAW",
        key,
      });
      if (row?.status === "COMPLETED" && row.response) {
        return NextResponse.json(row.response, {
          status: row.httpStatus || 200,
        });
      }
      return NextResponse.json(
        { error: "Un retrait est déjà en cours sur ce pot" },
        { status: 409 },
      );
    }
    if (error instanceof ZodError) {
      return NextResponse.json({ error: "Minimum 5" }, { status: 400 });
    }
    const message =
      error instanceof Error ? error.message : "Retrait impossible";
    const status = message.includes("déjà en cours") ? 409 : 400;
    return NextResponse.json({ error: message }, { status });
  }
}

export const POST = withWalletPin(["wallet.withdraw"], handlePOST);
