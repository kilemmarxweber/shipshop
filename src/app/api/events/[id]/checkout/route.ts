import { withWalletPin } from "@/lib/security/wallet-pin/guard";
import { refusePendingPasswordChange } from "@/lib/security/money-access";
import {
    findIdempotentOp,
    isUniqueConflict,
    fingerprintPayload,
    replayIfComplete,
} from "@/lib/payments/idempotent-op";
import { auditFromRequest, idempotencyFrom } from "@/lib/payments/ledger";
import { requireBuyerSession, ticketHttp } from "@/lib/tickets/auth";
import { purchaseTickets } from "@/lib/tickets/ledger";
import { NextResponse } from "next/server";
import { z } from "zod";
import { refuseWorkAccountPurchase } from "@/lib/work-account";

const schema = z.object({
  ticketTypeId: z.string().min(1),
  qty: z.number().int().min(1).max(10).default(1),
  acceptedNonRefundable: z.literal(true),
});

type Ctx = { params: Promise<{ id: string }> };

async function handlePOST(req: Request, ctx: Ctx) {
  const auth = await requireBuyerSession();
  if (auth.error) return auth.error;
  const pending = await refusePendingPasswordChange(auth.session.user.id);
  if (pending) return pending;
  const refused = await refuseWorkAccountPurchase(auth.session.user.id);
  if (refused) return refused;
  const { id } = await ctx.params;
  let key: string;
  try {
    key = idempotencyFrom(req);
  } catch {
    return NextResponse.json(
      { error: "Clé d’idempotence manquante" },
      { status: 400 },
    );
  }
  const parsed = schema.safeParse(await req.json());
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Accepte la politique non remboursable et choisis un billet" },
      { status: 400 },
    );
  }
  const body = { eventId: id, ...parsed.data };
  const requestHash = fingerprintPayload(body);
  const existing = await findIdempotentOp({
    userId: auth.session.user.id,
    scope: "TICKET",
    key,
  });
  try {
    const replay = replayIfComplete(existing, requestHash);
    if (replay?.response) {
      return NextResponse.json(replay.response, {
        status: replay.httpStatus || 200,
        headers: { "x-idempotent-replay": "1" },
      });
    }
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Idempotence" },
      { status: 409 },
    );
  }

  const audit = auditFromRequest(req, auth.session.user.id);
  try {
    const payload = await purchaseTickets({
      buyerUserId: auth.session.user.id,
      eventId: id,
      ticketTypeId: parsed.data.ticketTypeId,
      qty: parsed.data.qty,
      acceptedNonRefundable: parsed.data.acceptedNonRefundable,
      audit,
      idempotency: { key, requestHash },
    });
    return NextResponse.json(payload);
  } catch (error) {
    // Deux envois en même temps : le second rend la réponse du premier.
    if (isUniqueConflict(error)) {
      const row = await findIdempotentOp({ userId: auth.session.user.id, scope: "TICKET", key });
      if (row?.status === "COMPLETED" && row.response) {
        return NextResponse.json(row.response, { status: row.httpStatus || 200 });
      }
    }
    return ticketHttp(error);
  }
}

export const POST = withWalletPin(["event.tickets"], handlePOST);
