import { NextResponse } from "next/server";
import { z } from "zod";
import { assertChipShopOwner } from "@/lib/kyc";
import { enforceApiSecurity } from "@/lib/security";
import {
  blockHold,
  holdHours,
  listContactChanges,
  releaseHold,
  setHoldHours,
} from "@/lib/security/contact-review";
import { walletPinFailure } from "@/lib/security/wallet-pin/guard";
import { HOLD_HOURS_MAX, HOLD_HOURS_MIN } from "@/lib/security/wallet-pin/rules";
import { getSession } from "@/lib/session";

/** Réservé à l'owner ou à un admin Kuetu Shop. */
async function requireAdmin(req: Request) {
  const session = await getSession();
  if (!session) {
    return { error: NextResponse.json({ error: "Non authentifié" }, { status: 401 }) };
  }
  const blocked = await enforceApiSecurity({ request: req, bucket: "sensitive", session, failClosed: true });
  if (blocked) return { error: blocked };
  const { isOwner } = await assertChipShopOwner(session.user.id);
  if (!isOwner) {
    return { error: NextResponse.json({ error: "Réservé à l'owner ou à un admin Kuetu Shop" }, { status: 403 }) };
  }
  return { actor: { id: session.user.id, name: session.user.name } };
}

export async function GET(req: Request) {
  const gate = await requireAdmin(req);
  if (gate.error) return gate.error;
  const [items, hours] = await Promise.all([listContactChanges(gate.actor.id), holdHours()]);
  return NextResponse.json({ items, holdHours: hours });
}

const reason = z.string().trim().min(3).max(280);
const actionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("release"), userId: z.string().min(1), reason }),
  z.object({ action: z.literal("block"), userId: z.string().min(1), reason }),
  z.object({ action: z.literal("set_delay"), hours: z.number().int().min(HOLD_HOURS_MIN).max(HOLD_HOURS_MAX) }),
]);

export async function POST(req: Request) {
  const gate = await requireAdmin(req);
  if (gate.error) return gate.error;
  const parsed = actionSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Données invalides : motif (3 caractères) ou délai (1 à 168 h)" }, { status: 400 });
  }
  const body = parsed.data;
  try {
    if (body.action === "set_delay") await setHoldHours(gate.actor, body.hours);
    else if (body.action === "release") await releaseHold(gate.actor, body.userId, body.reason);
    else await blockHold(gate.actor, body.userId, body.reason);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return walletPinFailure(error);
  }
}
