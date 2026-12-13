import { prisma, withDbRetry } from "@/lib/prisma";
import { assertCanManageShop } from "@/lib/shop-access";
import type { ReportTarget } from "@/lib/content-reports-shared";

export * from "@/lib/content-reports-shared";

export type ResolvedTarget = {
  /** Libellé lisible (titre, nom…). */
  label: string;
  /** Extrait du texte signalé (commentaire, message…). */
  excerpt?: string | null;
  /** Compte propriétaire du contenu. */
  ownerUserId: string | null;
  /** Lien web pour l'admin. */
  href: string | null;
};

export type ResolveResult =
  | { ok: true; target: ResolvedTarget }
  | { ok: false; status: 403 | 404; error: string };

const clip = (value: string | null | undefined, max = 280) => {
  const v = value?.trim();
  if (!v) return null;
  return v.length > max ? `${v.slice(0, max - 1)}…` : v;
};

const notFound: ResolveResult = {
  ok: false,
  status: 404,
  error: "Contenu introuvable ou déjà retiré",
};

/**
 * Vérifie que le contenu existe, que l'auteur du signalement y a accès
 * (messages privés : participants uniquement) et fige un libellé.
 */
export async function resolveReportTarget(
  type: ReportTarget,
  id: string,
  reporterId: string,
): Promise<ResolveResult> {
  switch (type) {
    case "PRODUCT": {
      const row = await withDbRetry(() =>
        prisma.product.findUnique({
          where: { id },
          select: { title: true, shop: { select: { name: true, ownerUserId: true } } },
        }),
      );
      if (!row) return notFound;
      return {
        ok: true,
        target: {
          label: `${row.title} · ${row.shop.name}`,
          ownerUserId: row.shop.ownerUserId,
          href: `/product/${id}`,
        },
      };
    }
    case "SHOP": {
      const row = await withDbRetry(() =>
        prisma.shop.findUnique({
          where: { id },
          select: { name: true, slug: true, ownerUserId: true },
        }),
      );
      if (!row) return notFound;
      return {
        ok: true,
        target: {
          label: row.name,
          ownerUserId: row.ownerUserId,
          href: `/shop/${row.slug}`,
        },
      };
    }
    case "USER": {
      const row = await withDbRetry(() =>
        prisma.user.findUnique({ where: { id }, select: { name: true } }),
      );
      if (!row) return notFound;
      return {
        ok: true,
        target: { label: row.name || "Compte", ownerUserId: id, href: null },
      };
    }
    case "STORY": {
      const row = await withDbRetry(() =>
        prisma.shopStory.findUnique({
          where: { id },
          select: {
            caption: true,
            mediaUrl: true,
            authorUserId: true,
            shop: { select: { name: true, slug: true, ownerUserId: true } },
          },
        }),
      );
      if (!row) return notFound;
      return {
        ok: true,
        target: {
          label: `Story de ${row.shop.name}`,
          excerpt: clip(row.caption) ?? row.mediaUrl,
          ownerUserId: row.authorUserId ?? row.shop.ownerUserId,
          href: `/shop/${row.shop.slug}`,
        },
      };
    }
    case "LIVE": {
      const row = await withDbRetry(() =>
        prisma.creatorLive.findUnique({
          where: { id },
          select: { title: true, userId: true, user: { select: { name: true } } },
        }),
      );
      if (!row) return notFound;
      return {
        ok: true,
        target: {
          label: `${row.title} · ${row.user.name}`,
          ownerUserId: row.userId,
          href: `/live/${id}`,
        },
      };
    }
    case "COMMENT": {
      const row = await withDbRetry(() =>
        prisma.productComment.findUnique({
          where: { id },
          select: {
            body: true,
            userId: true,
            productId: true,
            user: { select: { name: true } },
          },
        }),
      );
      if (!row) return notFound;
      return {
        ok: true,
        target: {
          label: `Commentaire de ${row.user.name}`,
          excerpt: clip(row.body),
          ownerUserId: row.userId,
          href: `/product/${row.productId}`,
        },
      };
    }
    case "LIVE_CHAT": {
      const row = await withDbRetry(() =>
        prisma.liveChatMessage.findUnique({
          where: { id },
          select: {
            body: true,
            userId: true,
            liveId: true,
            user: { select: { name: true } },
          },
        }),
      );
      if (!row) return notFound;
      return {
        ok: true,
        target: {
          label: `Message live de ${row.user.name}`,
          excerpt: clip(row.body),
          ownerUserId: row.userId,
          href: `/live/${row.liveId}`,
        },
      };
    }
    case "MESSAGE":
    case "CONVERSATION": {
      const conversationId =
        type === "MESSAGE"
          ? (
              await withDbRetry(() =>
                prisma.message.findUnique({
                  where: { id },
                  select: { conversationId: true },
                }),
              )
            )?.conversationId
          : id;
      if (!conversationId) return notFound;
      const conv = await withDbRetry(() =>
        prisma.conversation.findUnique({
          where: { id: conversationId },
          select: {
            buyerId: true,
            shopId: true,
            buyer: { select: { name: true } },
            shop: { select: { name: true, ownerUserId: true } },
          },
        }),
      );
      if (!conv) return notFound;
      const isBuyer = conv.buyerId === reporterId;
      const isShopSide =
        !isBuyer && (await assertCanManageShop(reporterId, conv.shopId)).ok;
      if (!isBuyer && !isShopSide) {
        return {
          ok: false,
          status: 403,
          error: "Tu ne participes pas à cette conversation",
        };
      }
      const otherName = isBuyer ? conv.shop.name : conv.buyer.name;
      const otherId = isBuyer ? conv.shop.ownerUserId : conv.buyerId;
      if (type === "CONVERSATION") {
        return {
          ok: true,
          target: {
            label: `Conversation avec ${otherName}`,
            ownerUserId: otherId,
            href: null,
          },
        };
      }
      const msg = await withDbRetry(() =>
        prisma.message.findUnique({
          where: { id },
          select: { body: true, senderId: true },
        }),
      );
      if (!msg) return notFound;
      return {
        ok: true,
        target: {
          label: `Message dans la conversation avec ${otherName}`,
          excerpt: clip(msg.body),
          ownerUserId: msg.senderId,
          href: null,
        },
      };
    }
    case "WANTED": {
      const row = await withDbRetry(() =>
        prisma.wantedRequest.findUnique({
          where: { id },
          select: { title: true, buyerId: true },
        }),
      );
      if (!row) return notFound;
      return {
        ok: true,
        target: {
          label: row.title,
          ownerUserId: row.buyerId,
          href: `/wanted/${id}`,
        },
      };
    }
    case "EVENT": {
      const row = await withDbRetry(() =>
        prisma.event.findUnique({
          where: { id },
          select: { title: true, organizerUserId: true },
        }),
      );
      if (!row) return notFound;
      return {
        ok: true,
        target: {
          label: row.title,
          ownerUserId: row.organizerUserId,
          href: `/events/${id}`,
        },
      };
    }
  }
}
