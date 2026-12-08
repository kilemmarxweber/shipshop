import { NextResponse } from "next/server";

import { canAccessConversation } from "@/lib/conversation-access";
import { prisma, withDbRetry } from "@/lib/prisma";
import { getSession } from "@/lib/session";

/**
 * Accusé « lu » sans recharger le fil : utilisé par l'app mobile (file
 * hors ligne, bouton « Marquer comme lu » des notifications). Mêmes règles
 * que l'ouverture du fil (GET /api/conversations/:id), sans renvoyer les messages.
 */
export async function POST(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }

  const { id } = await params;
  const conversation = await canAccessConversation(session.user.id, id);
  if (!conversation) {
    return NextResponse.json({ error: "Conversation introuvable" }, { status: 404 });
  }

  const { count } = await withDbRetry(() =>
    prisma.message.updateMany({
      where: {
        conversationId: id,
        senderId: { not: session.user.id },
        readAt: null,
        NOT: { isUrgent: true, requiresAck: true },
      },
      data: { readAt: new Date() },
    }),
  );
  return NextResponse.json({ ok: true, read: count });
}
