/**
 * ShopCreator — ce que le promoteur voit pendant son propre direct : les ventes
 * venues de ce live et le catalogue à montrer, avec sa part sur chaque article.
 */
import { CreatorError } from "@/lib/creator/creator";
import { COMMISSION_FIELDS, commissionOf, isAcceptedPromoter } from "@/lib/creator/creator.server";
import { resolveLiveShop } from "@/lib/growth/live-shop";
import { prisma, withDbRetry } from "@/lib/prisma";
import { OPEN_SHOP } from "@/lib/shop-open";

export async function promoterLive(userId: string, liveId: string) {
  const live = await withDbRetry(() =>
    prisma.creatorLive.findUnique({ where: { id: liveId }, select: { userId: true, productId: true, creatorPromo: true } }),
  );
  if (!live || live.userId !== userId || !live.creatorPromo) {
    throw new CreatorError("Ce live n'est pas le tien", 404, "NOT_PROMOTER_LIVE");
  }
  const shop = await resolveLiveShop(live);
  // Accord retiré pendant le direct : plus de catalogue à montrer.
  const accepted = shop ? await isAcceptedPromoter(prisma, shop.id, userId) : false;
  const [products, orders] = await Promise.all([
    shop && accepted
      ? withDbRetry(() =>
          prisma.product.findMany({
            where: { shopId: shop.id, status: "ACTIVE", shop: OPEN_SHOP },
            orderBy: [{ creatorCommissionBps: "desc" }, { updatedAt: "desc" }],
            take: 40,
            select: { id: true, title: true, images: true, priceCents: true, currency: true, creatorCommissionBps: true },
          }),
        )
      : Promise.resolve([]),
    withDbRetry(() =>
      prisma.order.findMany({
        where: { creatorLiveId: liveId, attributedCreatorId: userId },
        take: 500,
        select: COMMISSION_FIELDS,
      }),
    ),
  ]);
  const pending = new Map<string, number>();
  let count = 0;
  for (const order of orders) {
    const { status, amountCents, currency } = commissionOf(order);
    if (status === "CANCELLED") continue;
    count += 1;
    if (status === "PENDING") pending.set(currency, (pending.get(currency) ?? 0) + amountCents);
  }
  return { orders: count, pending: [...pending].map(([currency, cents]) => ({ currency, cents })), products };
}
