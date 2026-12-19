import { NextResponse } from "next/server";
import { z } from "zod";
import { pullInbox } from "@/lib/notify/pull";
import { isPullToken } from "@/lib/notify/pull-token";
import { takeDistributedRateLimit } from "@/lib/security/rate-limit";
import { getSession } from "@/lib/session";

const schema = z.object({
  token: z.string().refine(isPullToken),
  /** Livraisons affichées au passage précédent. */
  ack: z.array(z.string().min(1).max(64)).max(200).default([]),
});

/**
 * Retrait des notifications par un téléphone sans jeton push. Renvoie
 * uniquement celles du compte connecté, pour l'appareil qui les demande.
 */
export async function POST(req: Request) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Demande invalide" }, { status: 400 });
  }
  const limit = await takeDistributedRateLimit(`push-inbox:${session.user.id}`, 40, 60_000);
  if (!limit.allowed) {
    return NextResponse.json({ error: "Trop de demandes" }, { status: 429 });
  }
  const result = await pullInbox({
    userId: session.user.id,
    token: parsed.data.token,
    ack: parsed.data.ack,
  });
  return NextResponse.json(result, { headers: { "Cache-Control": "private, no-store" } });
}
