import { buyPass, buyReplay, passPrices } from "@/lib/events/live.server";
import { fingerprintPayload, findIdempotentOp, isUniqueConflict, replayIfComplete } from "@/lib/payments/idempotent-op";
import { auditFromRequest, idempotencyFrom } from "@/lib/payments/ledger";
import { refusePendingPasswordChange } from "@/lib/security/money-access";
import { withWalletPin } from "@/lib/security/wallet-pin/guard";
import { requireBuyerSession, ticketHttp } from "@/lib/tickets/auth";
import { refuseWorkAccountPurchase } from "@/lib/work-account";
import { NextResponse } from "next/server";
import { z } from "zod";

const schema = z.discriminatedUnion("kind", [
  z.object({ kind: z.enum(["DAY", "MONTH"]), acceptedNonRefundable: z.literal(true) }),
  // Revoir un événement passé.
  z.object({ kind: z.literal("REPLAY"), eventId: z.string().min(1).max(100), acceptedNonRefundable: z.literal(true) }),
]);

export async function GET() {
  return NextResponse.json({ passes: await passPrices() });
}

async function handlePOST(req: Request) {
  const auth = await requireBuyerSession();
  if (auth.error) return auth.error;
  const userId = auth.session.user.id;
  const pending = await refusePendingPasswordChange(userId);
  if (pending) return pending;
  const refused = await refuseWorkAccountPurchase(userId);
  if (refused) return refused;
  let key: string;
  try {
    key = idempotencyFrom(req);
  } catch {
    return NextResponse.json({ error: "Clé d’idempotence manquante" }, { status: 400 });
  }
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Accepte la politique non remboursable et choisis un forfait" }, { status: 400 });
  }
  const requestHash = fingerprintPayload(parsed.data);
  const existing = await findIdempotentOp({ userId, scope: "LIVE_PASS", key });
  try {
    const replay = replayIfComplete(existing, requestHash);
    if (replay?.response) {
      return NextResponse.json(replay.response, {
        status: replay.httpStatus || 200,
        headers: { "x-idempotent-replay": "1" },
      });
    }
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Idempotence" }, { status: 409 });
  }
  try {
    const order = { userId, audit: auditFromRequest(req, userId), idempotency: { key, requestHash } };
    return NextResponse.json(
      parsed.data.kind === "REPLAY"
        ? await buyReplay({ ...order, eventId: parsed.data.eventId })
        : await buyPass({ ...order, kind: parsed.data.kind }),
    );
  } catch (error) {
    // Deux envois en même temps : le second rend la réponse du premier.
    if (isUniqueConflict(error)) {
      const row = await findIdempotentOp({ userId, scope: "LIVE_PASS", key });
      if (row?.status === "COMPLETED" && row.response) {
        return NextResponse.json(row.response, { status: row.httpStatus || 200 });
      }
    }
    return ticketHttp(error);
  }
}

export const POST = withWalletPin(["live.pass"], handlePOST);
