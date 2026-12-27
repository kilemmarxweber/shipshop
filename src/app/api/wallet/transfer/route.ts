import { withWalletPin } from "@/lib/security/wallet-pin/guard";
import { refusePendingPasswordChange } from "@/lib/security/money-access";
import { APP_CURRENCIES } from "@/lib/money";
import { auditFromRequest, idempotencyFrom } from "@/lib/payments/ledger";
import {
    IdempotencyConflictError,
    transferFromBalance,
} from "@/lib/payments/mobile-money";
import { prisma } from "@/lib/prisma";
import { getSession } from "@/lib/session";
import { refundDueBlockMessage } from "@/lib/shipdeal-preorder/refund-due";
import { NextResponse } from "next/server";
import { z } from "zod";
import { refuseWorkAccountPurchase } from "@/lib/work-account";

const schema = z.object({
  amountCents: z.number().int().min(100),
  currency: z.enum(APP_CURRENCIES).default("USD"),
  beneficiaryUserId: z.string().min(1),
  idempotencyKey: z.string().optional(),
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

  try {
    const parsed = schema.parse(await req.json());
    const refused = await refuseWorkAccountPurchase(
      parsed.beneficiaryUserId,
      "Ce compte est un partenaire de livraison : il ne reçoit que l'argent des livraisons.",
    );
    if (refused) return refused;
    const result = await transferFromBalance({
      payerUserId: session.user.id,
      beneficiaryUserId: parsed.beneficiaryUserId,
      amountCents: parsed.amountCents,
      currency: parsed.currency,
      idempotencyKey: idempotencyFrom(req, parsed.idempotencyKey),
      audit: auditFromRequest(req, session.user.id, "USER"),
    });
    return NextResponse.json(result);
  } catch (error) {
    if (error instanceof IdempotencyConflictError) {
      return NextResponse.json({ error: error.message }, { status: 409 });
    }
    const message = error instanceof Error ? error.message : "Erreur wallet";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}

export const POST = withWalletPin(["wallet.transfer"], handlePOST);
