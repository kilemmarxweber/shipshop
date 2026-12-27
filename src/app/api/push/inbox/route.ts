import { startSpan } from "@sentry/nextjs";
import { NextResponse } from "next/server";
import { z } from "zod";
import { databaseNow, pullInbox, waitForDelivery } from "@/lib/notify/pull";
import { isPullToken } from "@/lib/notify/pull-token";
import { takeDistributedRateLimit } from "@/lib/security/rate-limit";
import { getSession } from "@/lib/session";

const schema = z.object({
  token: z.string().refine(isPullToken),
  /** Livraisons affichées au passage précédent. */
  ack: z.array(z.string().min(1).max(64)).max(200).default([]),
  /**
   * App ouverte : secondes d'attente si rien n'est prêt. La réponse part dès
   * qu'une alerte arrive (temps réel sans service push). 0 : tout de suite.
   */
  wait: z.number().int().min(0).max(25).default(0),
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
  const { token, ack, wait } = parsed.data;
  // 2 s de marge : une alerte écrite pendant le premier retrait n'est pas perdue.
  const since = wait ? new Date((await databaseNow()).getTime() - 2_000) : null;
  const { deviceId, body } = await pullInbox({ userId: session.user.id, token, ack });
  let result = body;
  if (since && deviceId && result.registered && result.notifications.length === 0) {
    // Attente voulue, à part dans la trace : la durée de la route n'est pas du travail.
    const arrived = await startSpan({ name: "attente d'une alerte", op: "queue.receive" }, () =>
      waitForDelivery({
        userId: session.user.id,
        deviceId,
        since,
        maxMs: wait * 1000,
        signal: req.signal,
      }),
    );
    if (arrived && !req.signal.aborted) {
      result = (await pullInbox({ userId: session.user.id, token, ack: [] })).body;
    }
  }
  // `longPoll` : l'app sait que ce serveur attend (sinon elle garde son rythme).
  return NextResponse.json(
    { ...result, longPoll: wait > 0 },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
