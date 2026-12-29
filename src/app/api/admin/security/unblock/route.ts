import { NextResponse } from "next/server";
import { z } from "zod";
import { assertChipShopOwner } from "@/lib/kyc";
import { enforceApiSecurity } from "@/lib/security";
import { blockedPins, findAccount, unblock, UnblockError } from "@/lib/security/support-unblock";
import { getSession } from "@/lib/session";

/** Réservé à l'owner ou à un admin ShipShop. */
async function requireAdmin(req: Request) {
  const session = await getSession();
  if (!session) {
    return { error: NextResponse.json({ error: "Non authentifié" }, { status: 401 }) };
  }
  const blocked = await enforceApiSecurity({ request: req, bucket: "sensitive", session, failClosed: true });
  if (blocked) return { error: blocked };
  const { isOwner } = await assertChipShopOwner(session.user.id);
  if (!isOwner) {
    return { error: NextResponse.json({ error: "Réservé à l'owner ou à un admin Kwetu Shop" }, { status: 403 }) };
  }
  return { actor: { id: session.user.id, name: session.user.name } };
}

/** `?q=` numéro ou e-mail ; sans lui, les codes PIN bloqués. */
export async function GET(req: Request) {
  const gate = await requireAdmin(req);
  if (gate.error) return gate.error;
  const query = new URL(req.url).searchParams.get("q")?.trim();
  if (!query) return NextResponse.json({ blocked: await blockedPins(gate.actor.id) });
  const account = await findAccount(query, gate.actor.id);
  return account
    ? NextResponse.json({ account })
    : NextResponse.json({ error: "Aucun compte avec ce numéro ou cet e-mail" }, { status: 404 });
}

const schema = z.object({
  action: z.enum(["pin", "login", "activate_pin"]),
  userId: z.string().min(1),
  reason: z.string().trim().min(3).max(280),
});

export async function POST(req: Request) {
  const gate = await requireAdmin(req);
  if (gate.error) return gate.error;
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Note d'abord comment tu as vérifié (motif)" }, { status: 400 });
  }
  const { userId, action, reason } = parsed.data;
  try {
    await unblock(gate.actor, userId, action, reason);
    return NextResponse.json({ ok: true });
  } catch (error) {
    if (error instanceof UnblockError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    throw error;
  }
}
