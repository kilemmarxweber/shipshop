import { Prisma } from "@/generated/prisma/client";
import {
  livePurchaseBuyerName,
  withPurchaseBurst,
  type LivePurchaseBurst,
} from "@/lib/growth/live-overlays";
import { resolveLiveShop } from "@/lib/growth/live-shop";
import { formatMoney } from "@/lib/money";
import { prisma, withDbRetry } from "@/lib/prisma";

/** L'acheteur regardait le live il y a moins de 20 min (temps de payer). */
export const LIVE_PURCHASE_WATCH_MS = 20 * 60_000;
/** Une commande rejouée plus tard (idempotence) n'est pas ré-annoncée. */
const FRESH_ORDER_MS = 3 * 60_000;

function firstPhoto(images: string[] | null | undefined) {
  const list = (images ?? []).filter(Boolean);
  return (
    list.find((url) => !/\.(mp4|webm|mov|m4v)(\?|$)/i.test(url)) ??
    list[0]?.replace(/\.(mp4|webm|mov|m4v)(\?|$)/i, ".jpg$2") ??
    null
  );
}

/**
 * Achat payé par un client qui suit le live de la boutique : annonce à tout
 * le live (effet cadeau + nom du client, produit et prix) et ligne dans le
 * chat. Ne bloque jamais la commande.
 */
export async function announceLivePurchases(
  buyerId: string,
  orderIds: string[],
): Promise<number> {
  if (!orderIds.length) return 0;
  try {
    const now = Date.now();
    const orders = await withDbRetry(() =>
      prisma.order.findMany({
        where: {
          id: { in: orderIds },
          buyerId,
          createdAt: { gte: new Date(now - FRESH_ORDER_MS) },
        },
        orderBy: { createdAt: "asc" },
        select: {
          id: true,
          shopId: true,
          productId: true,
          productCents: true,
          quantity: true,
          product: { select: { title: true, images: true, currency: true } },
          shop: { select: { ownerUserId: true } },
        },
      }),
    );
    const owners = [
      ...new Set(
        orders
          .map((order) => order.shop.ownerUserId)
          .filter((id): id is string => Boolean(id)),
      ),
    ];
    if (!owners.length) return 0;
    const lives = await withDbRetry(() =>
      prisma.creatorLive.findMany({
        where: { userId: { in: owners }, status: { in: ["LIVE", "PAUSED"] } },
        select: { id: true, userId: true, productId: true },
      }),
    );
    if (!lives.length) return 0;
    const buyer = await withDbRetry(() =>
      prisma.user.findUnique({
        where: { id: buyerId },
        select: { name: true, image: true },
      }),
    );
    const buyerName = livePurchaseBuyerName(buyer?.name);
    let announced = 0;

    for (const live of lives) {
      const watching = await withDbRetry(() =>
        prisma.liveViewerPresence.findFirst({
          where: {
            liveId: live.id,
            userId: buyerId,
            lastSeenAt: { gte: new Date(now - LIVE_PURCHASE_WATCH_MS) },
          },
          select: { id: true },
        }),
      );
      if (!watching) continue;
      const shop = await resolveLiveShop(live);
      if (!shop) continue;

      // Une annonce par produit (le panier crée une commande par unité).
      const byProduct = new Map<string, typeof orders>();
      for (const order of orders) {
        if (order.shopId !== shop.id) continue;
        const list = byProduct.get(order.productId) ?? [];
        list.push(order);
        byProduct.set(order.productId, list);
      }

      for (const [productId, group] of byProduct) {
        const first = group[0];
        const quantity = group.reduce(
          (sum, order) => sum + Math.max(1, order.quantity),
          0,
        );
        const burst: LivePurchaseBurst = {
          id: `pb_${first.id}`,
          buyerName,
          buyerImage: buyer?.image ?? null,
          productId,
          productTitle: first.product.title.slice(0, 120),
          productImage: firstPhoto(first.product.images),
          amountCents: group.reduce((sum, order) => sum + order.productCents, 0),
          currency: first.product.currency || "USD",
          quantity,
          at: Date.now(),
        };
        const current = await withDbRetry(() =>
          prisma.creatorLive.findUnique({
            where: { id: live.id },
            select: { overlays: true },
          }),
        );
        const overlays = withPurchaseBurst(current?.overlays, burst);
        if (!overlays) continue;
        await withDbRetry(() =>
          prisma.creatorLive.update({
            where: { id: live.id },
            data: { overlays: overlays as Prisma.InputJsonValue },
          }),
        );
        const qty = quantity > 1 ? `${quantity} × ` : "";
        await withDbRetry(() =>
          prisma.liveChatMessage.create({
            data: {
              liveId: live.id,
              userId: buyerId,
              body: `🛍️ vient d'acheter ${qty}« ${burst.productTitle} » · ${formatMoney(burst.amountCents, burst.currency)}`.slice(
                0,
                180,
              ),
            },
          }),
        ).catch(() => undefined);
        announced += 1;
      }
    }
    return announced;
  } catch (error) {
    console.error("[live-purchase]", error);
    return 0;
  }
}
