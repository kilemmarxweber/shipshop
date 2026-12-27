import { HAS_REAL_MESSAGE, NOT_A_LIKE } from "@/lib/like-messages";
import { NextResponse } from "next/server";
import { z } from "zod";
import { conversationInboxWhere, conversationMembership } from "@/lib/conversation-access";
import { scheduleNewMessagePush } from "@/lib/notify/message-push";
import { prisma, withDbRetry } from "@/lib/prisma";
import { getSession } from "@/lib/session";

const startSchema = z.object({
  shopId: z.string().min(1),
  productId: z.string().optional(),
  wantedRequestId: z.string().optional(),
  message: z.string().max(1000).optional(),
});

export async function GET() {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }

  try {
    const [inboxWhere, isMine] = await Promise.all([
      conversationInboxWhere(session.user.id),
      conversationMembership(session.user.id),
    ]);
    const conversations = await withDbRetry(() =>
      prisma.conversation.findMany({
        where: { AND: [inboxWhere, HAS_REAL_MESSAGE] },
        include: {
          shop: {
            select: {
              id: true,
              name: true,
              slug: true,
              logoUrl: true,
              ownerUserId: true,
            },
          },
          product: { select: { id: true, title: true, images: true } },
          wantedRequest: {
            select: { id: true, title: true, condition: true, budgetCents: true },
          },
          buyer: { select: { id: true, name: true, image: true } },
          messages: {
            where: NOT_A_LIKE,
            orderBy: { createdAt: "desc" },
            take: 1,
            select: {
              body: true,
              createdAt: true,
              senderId: true,
              isUrgent: true,
              requiresAck: true,
              readAt: true,
            },
          },
          _count: {
            select: {
              messages: {
                where: {
                  senderId: { not: session.user.id },
                  readAt: null,
                  ...NOT_A_LIKE,
                },
              },
            },
          },
        },
        orderBy: { updatedAt: "desc" },
      }),
    );

    const enriched = conversations.map((c) => {
      const unreadCount = isMine(c) ? c._count.messages : 0;
      return {
        ...c,
        unreadCount,
        urgentPending: Boolean(
          c.messages[0]?.isUrgent && c.messages[0]?.requiresAck,
        ),
      };
    });

    return NextResponse.json({ conversations: enriched });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Erreur conversations";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(req: Request) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }

  try {
    const body = startSchema.parse(await req.json());
    const shop = await withDbRetry(() =>
      prisma.shop.findUnique({ where: { id: body.shopId } }),
    );
    if (!shop) {
      return NextResponse.json({ error: "Boutique introuvable" }, { status: 404 });
    }

    let buyerId = session.user.id;
    if (body.wantedRequestId) {
      const wanted = await withDbRetry(() =>
        prisma.wantedRequest.findUnique({
          where: { id: body.wantedRequestId },
          select: { buyerId: true },
        }),
      );
      if (!wanted) {
        return NextResponse.json({ error: "Demande introuvable" }, { status: 404 });
      }
      const isShopStaff =
        shop.ownerUserId === session.user.id || wanted.buyerId === session.user.id;
      if (!isShopStaff) {
        return NextResponse.json({ error: "Accès refusé" }, { status: 403 });
      }
      buyerId = wanted.buyerId;
    }

    // L'article dont on parle : seulement s'il est bien de cette boutique.
    const product = body.productId
      ? await withDbRetry(() =>
          prisma.product.findFirst({
            where: { id: body.productId, shopId: shop.id },
            select: { id: true },
          }),
        )
      : null;

    let conversation = await withDbRetry(() =>
      prisma.conversation.findUnique({
        where: {
          buyerId_shopId: {
            buyerId,
            shopId: body.shopId,
          },
        },
      }),
    );

    if (!conversation) {
      conversation = await withDbRetry(() =>
        prisma.conversation.create({
          data: {
            buyerId,
            shopId: body.shopId,
            productId: product?.id,
            wantedRequestId: body.wantedRequestId,
          },
        }),
      );
    } else {
      conversation = await withDbRetry(() =>
        prisma.conversation.update({
          where: { id: conversation!.id },
          data: {
            // Une seule conversation par boutique : elle suit le dernier article demandé.
            ...(product ? { productId: product.id } : {}),
            ...(body.wantedRequestId && !conversation!.wantedRequestId
              ? { wantedRequestId: body.wantedRequestId }
              : {}),
            // Reprendre la conversation la rend visible des deux côtés.
            buyerDeletedAt: null,
            sellerDeletedAt: null,
          },
        }),
      );
    }

    const opener = body.message?.trim();
    if (opener) {
      const openerMessage = await withDbRetry(() =>
        prisma.message.create({
          data: {
            conversationId: conversation!.id,
            senderId: session.user.id,
            body: opener,
          },
          select: { id: true },
        }),
      );
      scheduleNewMessagePush({
        conversationId: conversation!.id,
        messageId: openerMessage.id,
        senderId: session.user.id,
        body: opener,
      });
      await withDbRetry(() =>
        prisma.conversation.update({
          where: { id: conversation!.id },
          data: { updatedAt: new Date() },
        }),
      );
    }

    return NextResponse.json({ conversation }, { status: 201 });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Erreur conversation";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
