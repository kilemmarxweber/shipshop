import { NextResponse } from "next/server";
import { z } from "zod";
import {
  CHAT_MAX_LENGTH,
  canWrite,
  chatRole,
  chatView,
  loadChatOrder,
  sendChatMessage,
} from "@/lib/delivery/chat";
import { waitForChat } from "@/lib/delivery/chat-events";
import { takeRateLimit } from "@/lib/rate-limit";
import { getSession } from "@/lib/session";

type Ctx = { params: Promise<{ id: string }> };

const NO_STORE = { "Cache-Control": "private, no-store" };

const notFound = () =>
  NextResponse.json({ error: "Commande introuvable" }, { status: 404, headers: NO_STORE });

/** Attente maximale d'une requête `?wait=` (sous le délai de Nginx, 60 s). */
const WAIT_MS = 25_000;

/**
 * GET — discussion de la livraison : acheteur, livreur de la course, ou sa
 * société (lecture seule). Les messages reçus passent en « lus ».
 *
 * `?wait=<version>` : si rien n'a changé depuis cette version, la réponse
 * attend (25 s au plus) un nouveau message ou une lecture, puis renvoie la
 * discussion ; sinon `{ unchanged: true }`. L'écran ne relit donc la base
 * que quand il se passe quelque chose.
 */
export async function GET(req: Request, ctx: Ctx) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  const { id } = await ctx.params;
  const userId = session.user.id;
  const load = async () => {
    const order = await loadChatOrder(id);
    // 404 aussi quand l'accès est refusé : on ne révèle pas l'existence.
    const role = order ? await chatRole(userId, order) : null;
    return order && role ? chatView(order, role, userId) : null;
  };
  let view = await load();
  if (!view) return notFound();
  const since = new URL(req.url).searchParams.get("wait");
  if (since && since === view.version) {
    // Trop d'attentes ouvertes : l'écran patiente avant de redemander.
    if (!takeRateLimit(`dlvwait:${userId}`, 120, 60_000)) {
      return NextResponse.json(
        { unchanged: true, version: view.version, retryMs: 15_000 },
        { headers: NO_STORE },
      );
    }
    const changed = await waitForChat(id, WAIT_MS, req.signal);
    if (!changed) {
      return NextResponse.json({ unchanged: true, version: view.version }, { headers: NO_STORE });
    }
    // Relu après le réveil : livreur changé, course terminée, nouveaux messages.
    view = await load();
    if (!view) return notFound();
  }
  return NextResponse.json(view, { headers: NO_STORE });
}

const schema = z.object({
  body: z
    .string()
    .trim()
    .min(1, "Message vide")
    .max(CHAT_MAX_LENGTH, `${CHAT_MAX_LENGTH} caractères au plus`),
});

/** POST — message de l'acheteur ou du livreur, pendant la course. */
export async function POST(req: Request, ctx: Ctx) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  const { id } = await ctx.params;
  const order = await loadChatOrder(id);
  if (!order) return notFound();
  const role = await chatRole(session.user.id, order);
  if (!role) return notFound();
  if (role === "company") {
    return NextResponse.json(
      { error: "La société lit la discussion sans écrire", code: "READ_ONLY" },
      { status: 403 },
    );
  }
  if (!canWrite(role, order)) {
    return NextResponse.json(
      {
        error: order.courier?.userId
          ? "La course est terminée : la discussion est fermée"
          : "Ce livreur n'a pas l'app : appelez-le ou écrivez-lui sur WhatsApp",
        code: "CLOSED",
      },
      { status: 409 },
    );
  }
  if (!takeRateLimit(`dlvchat:${session.user.id}`, 20, 60_000)) {
    return NextResponse.json(
      { error: "Trop de messages d'un coup. Réessayez dans un instant." },
      { status: 429 },
    );
  }
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Message invalide" },
      { status: 400 },
    );
  }
  const message = await sendChatMessage(order, role, session.user.id, parsed.data.body);
  return NextResponse.json(
    {
      message: {
        id: message.id,
        body: message.body,
        from: role,
        mine: true,
        readAt: null,
        createdAt: message.createdAt,
      },
    },
    { status: 201, headers: NO_STORE },
  );
}
