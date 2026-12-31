import { assertChipShopOwner } from "@/lib/kyc";
import { prisma, withDbRetry } from "@/lib/prisma";

/**
 * Inbox vendeur : propriétaire de la boutique, ou collègue invité par ce
 * propriétaire. Pas l'org Kuetu Shop entière (tous les comptes y sont membres).
 */
export async function shopIdsForSellerInbox(userId: string) {
  const { isOwner } = await assertChipShopOwner(userId);
  if (isOwner) {
    const shops = await withDbRetry(() =>
      prisma.shop.findMany({ select: { id: true } }),
    );
    return shops.map((s) => s.id);
  }
  const ownerIds = await shopOwnerIdsForStaff(userId);
  const shops = await withDbRetry(() =>
    prisma.shop.findMany({
      where: { ownerUserId: { in: ownerIds } },
      select: { id: true },
    }),
  );
  return shops.map((s) => s.id);
}

async function shopOwnerIdsForStaff(userId: string): Promise<string[]> {
  const ids = new Set<string>([userId]);
  const user = await withDbRetry(() =>
    prisma.user.findUnique({
      where: { id: userId },
      select: { email: true },
    }),
  );
  if (!user?.email) return [...ids];

  const invites = await withDbRetry(() =>
    prisma.invitation.findMany({
      where: {
        email: user.email,
        status: "accepted",
      },
      select: { inviterId: true },
    }),
  );
  for (const row of invites) ids.add(row.inviterId);
  return [...ids];
}

/**
 * Conversations où ce compte est l'acheteur ou la boutique. L'équipe Kuetu Shop
 * voit toutes les autres, mais elles ne lui sont pas adressées : ses lectures
 * ne comptent pas et rien n'y est « non lu » pour elle.
 */
export async function conversationMembership(userId: string) {
  const ownerIds = await shopOwnerIdsForStaff(userId);
  return (row: { buyerId: string; shop: { ownerUserId: string | null } }) =>
    row.buyerId === userId || (row.shop.ownerUserId != null && ownerIds.includes(row.shop.ownerUserId));
}

export async function conversationInboxWhere(userId: string) {
  const { isOwner } = await assertChipShopOwner(userId);
  if (isOwner) {
    // La plateforme voit toutes les conversations (modération), sauf celles
    // qu'elle a elle-même masquées côté acheteur.
    return {
      OR: [
        { buyerId: { not: userId } },
        { buyerId: userId, buyerDeletedAt: null },
      ],
    };
  }

  const ownerIds = await shopOwnerIdsForStaff(userId);
  return {
    OR: [
      { buyerId: userId, buyerDeletedAt: null },
      { shop: { ownerUserId: { in: ownerIds } }, sellerDeletedAt: null },
    ],
  };
}

export type ConversationAccessRole = "buyer" | "seller" | "platform";

/**
 * Rôle du demandeur sur une conversation déjà validée par
 * `canAccessConversation`. Sert à distinguer une suppression « côté compte »
 * (masquage) d'une suppression plateforme (effacement réel).
 */
export async function conversationAccessRole(
  userId: string,
  conversation: { buyerId: string; shop: { ownerUserId: string | null } },
): Promise<ConversationAccessRole | null> {
  const { isOwner } = await assertChipShopOwner(userId);
  if (isOwner) return "platform";

  if (conversation.buyerId === userId) return "buyer";
  if (conversation.shop.ownerUserId === userId) {
    return "seller";
  }
  return null;
}

export async function canAccessConversation(
  userId: string,
  conversationId: string,
) {
  const conversation = await withDbRetry(() =>
    prisma.conversation.findUnique({
      where: { id: conversationId },
      include: {
        shop: {
          select: {
            id: true,
            name: true,
            organizationId: true,
            ownerUserId: true,
            businessType: { select: { id: true, label: true } },
          },
        },
        product: {
          select: { id: true, title: true, images: true, priceCents: true },
        },
        wantedRequest: {
          select: {
            id: true,
            title: true,
            condition: true,
            budgetCents: true,
            images: true,
          },
        },
        buyer: { select: { id: true, name: true, image: true } },
      },
    }),
  );
  if (!conversation) return null;
  if (conversation.buyerId === userId) return conversation;

  const { isOwner } = await assertChipShopOwner(userId);
  if (isOwner) return conversation;

  const ownerIds = await shopOwnerIdsForStaff(userId);
  if (
    conversation.shop.ownerUserId &&
    ownerIds.includes(conversation.shop.ownerUserId)
  ) {
    return conversation;
  }
  return null;
}
