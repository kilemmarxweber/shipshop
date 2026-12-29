import { NOT_A_LIKE } from "@/lib/like-messages";
import { NextResponse } from "next/server";
import { z } from "zod";
import {
  canAccessConversation,
  conversationAccessRole,
  conversationMembership,
} from "@/lib/conversation-access";
import { scheduleNewMessagePush } from "@/lib/notify/message-push";
import { issueFiles } from "@/lib/issue-return";
import { prisma, withDbRetry } from "@/lib/prisma";
import { getSession } from "@/lib/session";
import {
  loadPreorderAccess,
  PREORDER_BLOCK_MESSAGE,
} from "@/lib/shipdeal-preorder/flags";

export async function GET(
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

  // Ouvrir un fil restaure la conversation masquée de son côté.
  const role = await conversationAccessRole(session.user.id, conversation);
  if (role === "buyer" && conversation.buyerDeletedAt) {
    await withDbRetry(() =>
      prisma.conversation.update({
        where: { id },
        data: { buyerDeletedAt: null },
      }),
    );
  } else if (role === "seller" && conversation.sellerDeletedAt) {
    await withDbRetry(() =>
      prisma.conversation.update({
        where: { id },
        data: { sellerDeletedAt: null },
      }),
    );
  }

  // Lecture par l'équipe Kwetu Shop : le message reste « non lu » pour son destinataire.
  const isMine = await conversationMembership(session.user.id);
  if (isMine(conversation)) {
    await withDbRetry(() =>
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
  }

  const [messages, openIssues] = await Promise.all([
    withDbRetry(() =>
      prisma.message.findMany({
        where: { conversationId: id, ...NOT_A_LIKE },
        orderBy: { createdAt: "asc" },
        include: {
          sender: { select: { id: true, name: true, image: true } },
          shipDeal: {
            select: {
              id: true,
              token: true,
              status: true,
              publicPriceCents: true,
              negotiatedCents: true,
              discountCents: true,
              discountPercent: true,
              quantity: true,
              shippingCents: true,
              totalCents: true,
              currency: true,
              note: true,
              expiresAt: true,
              productId: true,
              shopId: true,
              // ShipDeal 2.0 (précommande)
              mode: true,
              stage: true,
              optionColor: true,
              optionSize: true,
              allocatedQty: true,
              estimatedReadyAt: true,
              orderId: true,
            },
          },
        },
      }),
    ),
    withDbRetry(() =>
      prisma.orderIssue.findMany({
        where: {
          conversationId: id,
          status: { in: ["OPEN", "SELLER_REPLIED"] },
        },
        orderBy: { createdAt: "desc" },
        select: {
          id: true,
          orderId: true,
          type: true,
          description: true,
          status: true,
          createdAt: true,
        },
      }),
    ),
  ]);
  const files = await issueFiles(openIssues);

  return NextResponse.json({
    conversation,
    messages: messages.map((row) => ({
      ...row,
      shipDeal: row.shipDeal
        ? {
            ...row.shipDeal,
            discountPercent: Number(row.shipDeal.discountPercent),
            expiresAt: row.shipDeal.expiresAt?.toISOString() ?? null,
            estimatedReadyAt: row.shipDeal.estimatedReadyAt?.toISOString() ?? null,
          }
        : null,
    })),
    openIssues: openIssues.map((issue) => ({ ...issue, ...files.get(issue.id) })),
    // Côté vendeur : options du formulaire ShipDeal (variantes, précommande).
    offerOptions:
      role === "buyer" ? null : await loadOfferOptions(conversation),
  });
}

/**
 * Couleurs / tailles du produit (variante exacte d'une précommande) et accès
 * à la précommande : réservée aux boutiques vérifiées et activées.
 */
async function loadOfferOptions(conversation: {
  shop: { id: string };
  product: { id: string } | null;
}) {
  const [shop, product] = await Promise.all([
    withDbRetry(() =>
      prisma.shop.findUnique({
        where: { id: conversation.shop.id },
        select: { ownerUserId: true, shipDealPreorderEnabled: true },
      }),
    ),
    conversation.product
      ? withDbRetry(() =>
          prisma.product.findUnique({
            where: { id: conversation.product!.id },
            select: { colors: true, sizes: true, quantity: true, currency: true },
          }),
        )
      : null,
  ]);
  const access = shop
    ? await loadPreorderAccess(prisma, shop)
    : { verified: false, block: "SHOP_NOT_VERIFIED" as const, canPreorder: false };
  return {
    colors: product?.colors ?? [],
    sizes: product?.sizes ?? [],
    stock: product?.quantity ?? 0,
    currency: product?.currency ?? "USD",
    preorder: {
      canPreorder: access.canPreorder,
      verified: access.verified,
      block: access.block,
      message: access.block ? PREORDER_BLOCK_MESSAGE[access.block] : null,
    },
  };
}

const messageSchema = z.object({
  body: z.string().min(1).max(2000),
});

export async function POST(
  req: Request,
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

  try {
    const { body } = messageSchema.parse(await req.json());
    const isBuyer = conversation.buyerId === session.user.id;

    const message = await withDbRetry(() =>
      prisma.$transaction(async (tx) => {
        const created = await tx.message.create({
          data: {
            conversationId: id,
            senderId: session.user.id,
            body: body.trim(),
          },
          include: {
            sender: { select: { id: true, name: true, image: true } },
          },
        });

        // Réponse vendeur → acquitte les urgences en attente
        if (!isBuyer) {
          await tx.message.updateMany({
            where: {
              conversationId: id,
              isUrgent: true,
              requiresAck: true,
            },
            data: {
              requiresAck: false,
              readAt: new Date(),
            },
          });
          await tx.orderIssue.updateMany({
            where: {
              conversationId: id,
              status: "OPEN",
            },
            data: { status: "SELLER_REPLIED" },
          });
        }

        await tx.conversation.update({
          where: { id },
          data: {
            updatedAt: new Date(),
            // Un nouveau message rend la conversation visible des deux côtés.
            buyerDeletedAt: null,
            sellerDeletedAt: null,
          },
        });

        return created;
      }),
    );

    scheduleNewMessagePush({
      conversationId: id,
      messageId: message.id,
      senderId: session.user.id,
      body: message.body,
    });

    return NextResponse.json({ message }, { status: 201 });
  } catch (error) {
    const msg = error instanceof Error ? error.message : "Erreur message";
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}

export async function DELETE(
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

  const role = await conversationAccessRole(session.user.id, conversation);
  if (!role) {
    return NextResponse.json({ error: "Accès refusé" }, { status: 403 });
  }

  // Plateforme (owner/admin) : suppression réelle. Le participant masque
  // uniquement son inbox ; l'autre côté conserve son historique.
  if (role === "platform") {
    await withDbRetry(() =>
      prisma.conversation.delete({ where: { id } }),
    );
    return NextResponse.json({ deleted: true, mode: "hard" });
  }

  await withDbRetry(() =>
    prisma.conversation.update({
      where: { id },
      data:
        role === "buyer"
          ? { buyerDeletedAt: new Date() }
          : { sellerDeletedAt: new Date() },
    }),
  );

  return NextResponse.json({ deleted: true, mode: "hidden" });
}
