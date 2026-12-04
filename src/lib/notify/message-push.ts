/**
 * Push « nouveau message » (chat acheteur ↔ boutique).
 *
 * - Destinataires : l'acheteur si la boutique écrit ; sinon le propriétaire
 *   de la boutique et les collègues qu'il a invités. Jamais l'expéditeur.
 * - Pas d'entrée dans la cloche : l'onglet Messages a son propre compteur.
 * - Une notification par conversation sur l'appareil (tag Android /
 *   threadId iOS) : le dernier message remplace le précédent.
 * - Idempotent : `msg:<messageId>:<userId>`.
 */
import { after } from "next/server";
import { enqueueNotificationSafe } from "@/lib/notify/engine";
import { messagePreview } from "@/lib/notify/routing";
import { prisma, withDbRetry } from "@/lib/prisma";

async function sellerRecipients(ownerUserId: string | null) {
  if (!ownerUserId) return [];
  const ids = new Set<string>([ownerUserId]);
  const invites = await withDbRetry(() =>
    prisma.invitation.findMany({
      where: { inviterId: ownerUserId, status: "accepted" },
      select: { email: true },
      take: 50,
    }),
  );
  const emails = [...new Set(invites.map((i) => i.email.trim().toLowerCase()).filter(Boolean))];
  if (emails.length) {
    const staff = await withDbRetry(() =>
      prisma.user.findMany({
        where: { email: { in: emails, mode: "insensitive" } },
        select: { id: true },
      }),
    );
    for (const u of staff) ids.add(u.id);
  }
  return [...ids];
}

export async function notifyNewMessage(input: {
  conversationId: string;
  messageId: string;
  senderId: string;
  body: string;
  urgent?: boolean;
}) {
  const conversation = await withDbRetry(() =>
    prisma.conversation.findUnique({
      where: { id: input.conversationId },
      select: {
        id: true,
        buyerId: true,
        buyer: { select: { name: true } },
        shop: { select: { name: true, ownerUserId: true } },
        product: { select: { title: true } },
      },
    }),
  );
  if (!conversation) return 0;

  const fromBuyer = input.senderId === conversation.buyerId;
  const recipients = (
    fromBuyer ? await sellerRecipients(conversation.shop.ownerUserId) : [conversation.buyerId]
  ).filter((id) => id !== input.senderId);
  if (!recipients.length) return 0;

  const buyerName = conversation.buyer.name?.trim() || "Un client";
  const title = fromBuyer
    ? `${buyerName} · ${conversation.shop.name}`
    : conversation.shop.name;
  const body = messagePreview(input.body);

  let created = 0;
  for (const userId of recipients) {
    const res = await enqueueNotificationSafe({
      userId,
      eventType: input.urgent ? "MESSAGE_URGENT" : "MESSAGE_NEW",
      category: "messages",
      priority: input.urgent ? "critical" : "high",
      title,
      body,
      href: `/messages/${conversation.id}`,
      data: {
        conversationId: conversation.id,
        messageId: input.messageId,
        ...(conversation.product?.title ? { productTitle: conversation.product.title } : {}),
      },
      dedupeKey: `msg:${input.messageId}:${userId}`,
      groupKey: `conv-${conversation.id}`,
      categoryId: "message",
      notice: false,
      // Un message de plus de 2 jours n'a plus d'intérêt en alerte.
      expiresInMs: 2 * 24 * 3600_000,
    });
    if (res.created) created += 1;
  }
  return created;
}

/** À appeler après la réponse HTTP (ne retarde pas l'envoi du message). */
export function scheduleNewMessagePush(input: Parameters<typeof notifyNewMessage>[0]) {
  const run = () =>
    notifyNewMessage(input).catch((error) => console.error("[notify] message", error));
  try {
    after(run);
  } catch {
    void run();
  }
}
