import * as Sentry from "@sentry/nextjs";
import { after, NextResponse } from "next/server";
import { z } from "zod";
import {
  decideOrderRefund,
  OrderRefundError,
  planOrderRefund,
  sellerCoverage,
  sendOrderRefundNotices,
} from "@/lib/order-refund";
import { prisma } from "@/lib/prisma";
import { refundDueDays } from "@/lib/shipdeal-preorder/refund-due";
import { requirePlatformSession } from "@/lib/tickets/auth";

type Params = { params: Promise<{ issueId: string }> };

const decideSchema = z.object({
  note: z.string().trim().min(5, "Motif trop court").max(500),
  expectedRefundCents: z.number().int().nonnegative(),
});

function fail(error: unknown) {
  if (error instanceof OrderRefundError) {
    return NextResponse.json(
      { error: error.message, code: error.code },
      { status: error.status },
    );
  }
  // Deux décisions simultanées : la contrainte unique (orderId) tranche.
  if ((error as { code?: string } | null)?.code === "P2002") {
    return NextResponse.json(
      {
        error: "Un remboursement a déjà été décidé pour cette commande.",
        code: "ALREADY_DECIDED",
      },
      { status: 409 },
    );
  }
  console.error("[order-refund] decide", error);
  Sentry.captureException(error);
  return NextResponse.json(
    {
      error: "Remboursement impossible pour le moment. Rien n'a été débité.",
      code: "INTERNAL_ERROR",
    },
    { status: 500 },
  );
}

/** Montants calculés, sans rien écrire. */
export async function GET(_req: Request, { params }: Params) {
  const auth = await requirePlatformSession();
  if (auth.error) return auth.error;
  const { issueId } = await params;
  try {
    const result = await prisma.$transaction(async (tx) => {
      const issue = await tx.orderIssue.findUnique({
        where: { id: issueId },
        select: { orderId: true },
      });
      if (!issue) {
        throw new OrderRefundError(
          "Signalement introuvable",
          "ISSUE_NOT_FOUND",
          404,
        );
      }
      const plan = await planOrderRefund(tx, issue.orderId);
      return { plan, coverage: await sellerCoverage(tx, plan) };
    });
    const { plan, coverage } = result;
    return NextResponse.json({
      preview: {
        currency: plan.currency,
        delivery: plan.delivery,
        pickupProof: plan.pickupProof,
        productRefundCents: plan.productRefundCents,
        shippingPaidCents: plan.shippingPaidCents,
        shippingRefundCents: plan.shippingRefundCents,
        refundCents: plan.refundCents,
        sellerDueCents: plan.sellerDueCents,
        shipCashCents: plan.shipCashCents,
        // Jamais le solde du vendeur : seulement s'il couvre, sinon ce qui manque.
        covered: coverage.covered,
        missingCents: coverage.missingCents,
        dueDays: refundDueDays(),
      },
    });
  } catch (error) {
    return fail(error);
  }
}

/** Décision : rembourse tout de suite, ou dès que le vendeur a rendu l'argent. */
export async function POST(req: Request, { params }: Params) {
  const auth = await requirePlatformSession();
  if (auth.error) return auth.error;
  const { issueId } = await params;
  const parsed = decideSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: parsed.error.issues[0]?.message ?? "Données invalides",
        code: "INVALID_INPUT",
      },
      { status: 400 },
    );
  }
  try {
    const result = await prisma.$transaction(
      (tx) =>
        decideOrderRefund(tx, {
          issueId,
          supportUserId: auth.session.user.id,
          note: parsed.data.note,
          expectedRefundCents: parsed.data.expectedRefundCents,
        }),
      { timeout: 20_000 },
    );
    after(() => sendOrderRefundNotices(result.notices));
    return NextResponse.json({
      ok: true,
      status: result.status === "refunded" ? "REFUNDED" : "PENDING_FUNDS",
      refundCents: result.plan.refundCents,
      currency: result.plan.currency,
    });
  } catch (error) {
    return fail(error);
  }
}
