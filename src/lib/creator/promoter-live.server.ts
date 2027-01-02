/**
 * ShopCreator — ce que le promoteur voit pendant son propre direct : les ventes
 * venues de ce live et le catalogue à montrer, avec sa part sur chaque article.
 */
import { CreatorError, promoterBps } from "@/lib/creator/creator";
import { COMMISSION_FIELDS, commissionOf, RATE_FIELDS } from "@/lib/creator/creator.server";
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
  const agreement = shop
    ? await withDbRetry(() =>
        prisma.shopPromoter.findUnique({
          where: { shopId_userId: { shopId: shop.id, userId } },
          select: { status: true, liveCommissionBps: true, shop: { select: { promoterPromoBps: true } } },
        }),
      )
    : null;
  const accepted = agreement?.status === "ACCEPTED";
  const [catalog, orders] = await Promise.all([
    shop && accepted
      ? withDbRetry(() =>
          prisma.product.findMany({
            where: { shopId: shop.id, status: "ACTIVE", shop: OPEN_SHOP },
            orderBy: [{ creatorCommissionBps: "desc" }, { updatedAt: "desc" }],
            take: 40,
            select: { id: true, title: true, images: true, currency: true, ...RATE_FIELDS },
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
  // Sa part réelle : celle convenue, ou celle des articles en promotion.
  const products = catalog
    .map((row) => ({
      id: row.id,
      title: row.title,
      images: row.images,
      priceCents: row.priceCents,
      currency: row.currency,
      creatorCommissionBps: promoterBps(row, {
        agreedBps: agreement?.liveCommissionBps,
        promoBps: agreement?.shop.promoterPromoBps,
      }),
    }))
    .sort((a, b) => b.creatorCommissionBps - a.creatorCommissionBps);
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
