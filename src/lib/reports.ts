import type { OrderStatus, Prisma } from "@/generated/prisma/client";
import { assertChipShopOwner } from "@/lib/kyc";
import { shopFxRates, toUsdCents } from "@/lib/money";
import { seriesKey } from "@/lib/platform-revenue";
import { prisma, withDbRetry } from "@/lib/prisma";

export type ReportPeriod = "7d" | "30d" | "90d" | "all";

export const COMPLETED: OrderStatus[] = ["DELIVERED", "PICKED_UP"];
export const IN_PROGRESS: OrderStatus[] = [
  "PAID",
  "ASSIGNED",
  "FULFILLING",
  "OUT_FOR_DELIVERY",
  "READY_FOR_PICKUP",
  "AWAITING_CONFIRM",
  "FAILED",
];
export const CLOSED_BAD: OrderStatus[] = ["CANCELLED", "REFUNDED"];

export function parsePeriod(raw: string | null): ReportPeriod {
  if (raw === "7d" || raw === "30d" || raw === "90d" || raw === "all") {
    return raw;
  }
  return "30d";
}

export function periodStart(period: ReportPeriod): Date | null {
  if (period === "all") return null;
  const days = period === "7d" ? 7 : period === "90d" ? 90 : 30;
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - (days - 1));
  return d;
}

export function periodLabel(period: ReportPeriod) {
  return (
    {
      "7d": "7 jours",
      "30d": "30 jours",
      "90d": "90 jours",
      all: "Tout",
    } as const
  )[period];
}

/** Boutiques visibles selon le rôle. */
export async function resolveReportScope(userId: string) {
  const { org, isOwner } = await assertChipShopOwner(userId);

  if (isOwner) {
    // Toute la plateforme, quelle que soit l'organisation de la boutique.
    const shops = await withDbRetry(() =>
      prisma.shop.findMany({
        where: { isActive: true },
        select: {
          id: true,
          name: true,
          slug: true,
          ownerUserId: true,
          logoUrl: true,
          proUntil: true,
        },
        orderBy: { name: "asc" },
      }),
    );
    return { isOwner: true as const, orgId: org.id, shops };
  }

  // Vendeur : uniquement ses boutiques (pas toutes via membership org).
  const shops = await withDbRetry(() =>
    prisma.shop.findMany({
      where: {
        ownerUserId: userId,
        isActive: true,
      },
      select: {
        id: true,
        name: true,
        slug: true,
        ownerUserId: true,
        logoUrl: true,
        proUntil: true,
      },
      orderBy: { name: "asc" },
    }),
  );

  return { isOwner: false as const, orgId: org.id, shops };
}

export function orderDateFilter(
  from: Date | null,
): Prisma.OrderWhereInput | undefined {
  if (!from) return undefined;
  return { createdAt: { gte: from } };
}

export type OrderRow = {
  id: string;
  status: OrderStatus;
  productCents: number;
  shippingCents: number;
  protectionFeeCents: number;
  saleFeeCents: number;
  totalCents: number;
  amountCents: number;
  createdAt: Date;
  shopId: string;
  productId: string;
  product: { title: string; priceCents: number; quantity: number; images: string[] };
  shop: { id: string; name: string; ownerUserId: string | null };
  buyer: { id: string; name: string };
};

export function productRevenue(o: OrderRow) {
  return o.productCents || o.amountCents || 0;
}

/**
 * Situation des ventes par date : remises, en cours, annulées ou remboursées.
 * Par jour, ou par mois pour « Tout » (avant : « Tout » s'arrêtait 120 jours
 * après la première vente et perdait les plus récentes).
 */
export function buildSeries(orders: OrderRow[], from: Date | null, period: ReportPeriod) {
  const monthly = period === "all";
  // Date locale, comme les libellés et le début de période.
  const keyOf = (date: Date) => seriesKey(date, monthly ? "month" : "day");

  const start = new Date(
    from ?? (orders.length ? Math.min(...orders.map((o) => o.createdAt.getTime())) : Date.now()),
  );
  start.setHours(0, 0, 0, 0);
  if (monthly) start.setDate(1);

  const map = new Map<
    string,
    { label: string; revenueCents: number; orders: number; pendingCents: number; lostCents: number }
  >();
  const last = keyOf(new Date());
  const cursor = new Date(start);
  for (let n = 0; n < 400 && keyOf(cursor) <= last; n += 1) {
    map.set(keyOf(cursor), {
      label: cursor.toLocaleDateString(
        "fr-FR",
        monthly ? { month: "short", year: "2-digit" } : { day: "2-digit", month: "short" },
      ),
      revenueCents: 0,
      orders: 0,
      pendingCents: 0,
      lostCents: 0,
    });
    if (monthly) cursor.setMonth(cursor.getMonth() + 1);
    else cursor.setDate(cursor.getDate() + 1);
  }

  for (const o of orders) {
    const row = map.get(keyOf(o.createdAt));
    if (!row) continue;
    if (COMPLETED.includes(o.status)) {
      row.revenueCents += productRevenue(o);
      row.orders += 1;
    } else if (CLOSED_BAD.includes(o.status)) {
      row.lostCents += productRevenue(o);
    } else {
      row.pendingCents += productRevenue(o);
    }
  }

  return [...map.entries()].map(([date, v]) => ({ date, ...v }));
}

export function buildWeekdayHeat(orders: OrderRow[]) {
  const buckets = Array.from({ length: 7 }, (_, i) => ({
    day: ["Dim", "Lun", "Mar", "Mer", "Jeu", "Ven", "Sam"][i]!,
    index: i,
    revenueCents: 0,
    orders: 0,
  }));
  for (const o of orders.filter((x) => COMPLETED.includes(x.status))) {
    const i = o.createdAt.getDay();
    buckets[i]!.revenueCents += productRevenue(o);
    buckets[i]!.orders += 1;
  }
  // Décaler pour commencer lundi
  return [...buckets.slice(1), buckets[0]!].map(({ day, revenueCents, orders }) => ({
    day,
    revenueCents,
    orders,
  }));
}

export function buildHourHeat(orders: OrderRow[]) {
  const buckets = Array.from({ length: 24 }, (_, hour) => ({
    hour,
    label: `${String(hour).padStart(2, "0")}h`,
    revenueCents: 0,
    orders: 0,
  }));
  for (const o of orders.filter((x) => COMPLETED.includes(x.status))) {
    const h = o.createdAt.getHours();
    buckets[h]!.revenueCents += productRevenue(o);
    buckets[h]!.orders += 1;
  }
  return buckets;
}

export function summarizeOrders(orders: OrderRow[]) {
  let soldCents = 0;
  let shippingCents = 0;
  let protectionCents = 0;
  let saleFees = 0;
  let refundedCents = 0;
  let cancelledCents = 0;
  let inProgressCents = 0;
  let soldCount = 0;
  let refundedCount = 0;
  let cancelledCount = 0;
  let inProgressCount = 0;

  for (const o of orders) {
    const amount = productRevenue(o);
    if (COMPLETED.includes(o.status)) {
      soldCents += amount;
      shippingCents += o.shippingCents;
      protectionCents += o.protectionFeeCents;
      saleFees += o.saleFeeCents || 0;
      soldCount += 1;
    } else if (o.status === "REFUNDED") {
      refundedCents += amount;
      refundedCount += 1;
    } else if (o.status === "CANCELLED") {
      cancelledCents += amount;
      cancelledCount += 1;
    } else {
      inProgressCents += amount;
      inProgressCount += 1;
    }
  }

  return {
    soldCents,
    gmvCents: soldCents,
    aovCents: soldCount > 0 ? Math.round(soldCents / soldCount) : 0,
    takeRateBps: soldCents > 0 ? Math.round((saleFees * 10_000) / soldCents) : 0,
    vendorGainCents: Math.max(0, soldCents - saleFees),
    platformFeeCents: saleFees,
    shippingCents,
    refundedCents,
    cancelledCents,
    inProgressCents,
    soldCount,
    refundedCount,
    cancelledCount,
    inProgressCount,
    orderCount: orders.length,
  };
}

export async function loadOrdersForShops(
  shopIds: string[],
  from: Date | null,
): Promise<OrderRow[]> {
  if (shopIds.length === 0) return [];
  const rows = await withDbRetry(() =>
    prisma.order.findMany({
      where: {
        shopId: { in: shopIds },
        ...(from ? { createdAt: { gte: from } } : {}),
      },
      select: {
        id: true,
        status: true,
        productCents: true,
        shippingCents: true,
        protectionFeeCents: true,
        saleFeeCents: true,
        totalCents: true,
        amountCents: true,
        createdAt: true,
        shopId: true,
        productId: true,
        product: {
          select: {
            title: true,
            priceCents: true,
            quantity: true,
            images: true,
            currency: true,
          },
        },
        shop: {
          select: { id: true, name: true, ownerUserId: true, fxCdfPerUsd: true, fxKwPerUsd: true },
        },
        buyer: { select: { id: true, name: true } },
      },
      orderBy: { createdAt: "desc" },
    }),
  );
  return rows.map(toUsdOrder) as OrderRow[];
}

/**
 * Les rapports additionnent des commandes de plusieurs monnaies et affichent des
 * dollars : chaque montant est donc ramené en USD au taux de sa boutique.
 */
export function toUsdOrder<
  T extends {
    productCents: number;
    shippingCents: number;
    protectionFeeCents: number;
    saleFeeCents: number;
    totalCents: number;
    amountCents: number;
    product: { currency: string; priceCents: number };
    shop: { fxCdfPerUsd: number; fxKwPerUsd: number };
  },
>(order: T): T {
  const fx = shopFxRates(order.shop);
  const usd = (cents: number) => toUsdCents(cents, order.product.currency, fx);
  return {
    ...order,
    productCents: usd(order.productCents),
    shippingCents: usd(order.shippingCents),
    protectionFeeCents: usd(order.protectionFeeCents),
    saleFeeCents: usd(order.saleFeeCents),
    totalCents: usd(order.totalCents),
    amountCents: usd(order.amountCents),
    product: { ...order.product, priceCents: usd(order.product.priceCents) },
  };
}

export async function loadProductStats(shopIds: string[], from: Date | null) {
  if (shopIds.length === 0) return [];

  const products = await withDbRetry(() =>
    prisma.product.findMany({
      where: { shopId: { in: shopIds } },
      select: {
        id: true,
        title: true,
        priceCents: true,
        quantity: true,
        status: true,
        images: true,
        shopId: true,
        currency: true,
        shop: { select: { name: true, fxCdfPerUsd: true, fxKwPerUsd: true } },
      },
      orderBy: { updatedAt: "desc" },
    }),
  );

  const soldGroups = await withDbRetry(() =>
    prisma.order.groupBy({
      by: ["productId"],
      where: {
        shopId: { in: shopIds },
        status: { in: COMPLETED },
        ...(from ? { createdAt: { gte: from } } : {}),
      },
      _count: { _all: true },
      _sum: { productCents: true, amountCents: true },
    }),
  );

  const soldMap = new Map(
    soldGroups.map((g) => [
      g.productId,
      {
        soldQty: g._count._all,
        soldCents: g._sum.productCents || g._sum.amountCents || 0,
      },
    ]),
  );

  return products.map((p) => {
    const fx = shopFxRates(p.shop);
    const raw = soldMap.get(p.id) ?? { soldQty: 0, soldCents: 0 };
    const sold = { soldQty: raw.soldQty, soldCents: toUsdCents(raw.soldCents, p.currency, fx) };
    const stockQty = Math.max(0, p.quantity);
    const unsoldCents = toUsdCents(stockQty * p.priceCents, p.currency, fx);
    return {
      id: p.id,
      title: p.title,
      shopId: p.shopId,
      shopName: p.shop.name,
      priceCents: toUsdCents(p.priceCents, p.currency, fx),
      stockQty,
      status: p.status,
      image: p.images[0] ?? null,
      soldQty: sold.soldQty,
      soldCents: sold.soldCents,
      unsoldCents,
      /** Potentiel total stock + déjà vendu (période). */
      potentialCents: sold.soldCents + unsoldCents,
    };
  });
}

export async function loadAttentionItems(shopIds: string[], from: Date | null) {
  if (shopIds.length === 0) {
    return {
      cancelled: [] as AttentionOrder[],
      refunded: [] as AttentionOrder[],
      failed: [] as AttentionOrder[],
      openIssues: [] as AttentionIssue[],
    };
  }

  const dateFilter = from ? { createdAt: { gte: from } } : {};

  const [cancelled, refunded, failed, openIssues] = await Promise.all([
    withDbRetry(() =>
      prisma.order.findMany({
        where: { shopId: { in: shopIds }, status: "CANCELLED", ...dateFilter },
        take: 40,
        orderBy: { updatedAt: "desc" },
        select: attentionOrderSelect,
      }),
    ),
    withDbRetry(() =>
      prisma.order.findMany({
        where: { shopId: { in: shopIds }, status: "REFUNDED", ...dateFilter },
        take: 40,
        orderBy: { updatedAt: "desc" },
        select: attentionOrderSelect,
      }),
    ),
    withDbRetry(() =>
      prisma.order.findMany({
        where: { shopId: { in: shopIds }, status: "FAILED", ...dateFilter },
        take: 20,
        orderBy: { updatedAt: "desc" },
        select: attentionOrderSelect,
      }),
    ),
    withDbRetry(() =>
      prisma.orderIssue.findMany({
        where: {
          shopId: { in: shopIds },
          status: { in: ["OPEN", "SELLER_REPLIED"] },
          ...(from ? { createdAt: { gte: from } } : {}),
        },
        take: 30,
        orderBy: { createdAt: "desc" },
        select: {
          id: true,
          orderId: true,
          type: true,
          status: true,
          description: true,
          createdAt: true,
          conversationId: true,
          order: {
            select: {
              totalCents: true,
              product: { select: { title: true } },
              shop: { select: { name: true } },
              buyer: { select: { name: true } },
            },
          },
        },
      }),
    ),
  ]);

  return {
    cancelled: cancelled as AttentionOrder[],
    refunded: refunded as AttentionOrder[],
    failed: failed as AttentionOrder[],
    openIssues: openIssues as AttentionIssue[],
  };
}

const attentionOrderSelect = {
  id: true,
  status: true,
  totalCents: true,
  productCents: true,
  createdAt: true,
  updatedAt: true,
  product: { select: { title: true, images: true } },
  shop: { select: { id: true, name: true } },
  buyer: { select: { id: true, name: true } },
  pickupReceipt: { select: { redeemedAt: true } },
} satisfies Prisma.OrderSelect;

export type AttentionOrder = {
  id: string;
  status: OrderStatus;
  totalCents: number;
  productCents: number;
  createdAt: Date;
  updatedAt: Date;
  product: { title: string; images: string[] };
  shop: { id: string; name: string };
  buyer: { id: string; name: string };
  pickupReceipt: { redeemedAt: Date | null } | null;
};

export type AttentionIssue = {
  id: string;
  orderId: string;
  type: string;
  status: string;
  description: string;
  createdAt: Date;
  conversationId: string | null;
  order: {
    totalCents: number;
    product: { title: string };
    shop: { name: string };
    buyer: { name: string };
  };
};

export async function loadVendorBalances(
  shops: { id: string; name: string; ownerUserId: string | null }[],
) {
  const ownerIds = [
    ...new Set(shops.map((s) => s.ownerUserId).filter(Boolean) as string[]),
  ];
  if (ownerIds.length === 0) {
    return shops.map((s) => ({
      shopId: s.id,
      shopName: s.name,
      ownerUserId: s.ownerUserId,
      ownerName: null as string | null,
      balanceCents: 0,
    }));
  }

  const users = await withDbRetry(() =>
    prisma.user.findMany({
      where: { id: { in: ownerIds } },
      select: {
        id: true,
        name: true,
        wallet: { select: { balanceCents: true } },
      },
    }),
  );
  const byId = new Map(users.map((u) => [u.id, u]));

  return shops.map((s) => {
    const owner = s.ownerUserId ? byId.get(s.ownerUserId) : null;
    return {
      shopId: s.id,
      shopName: s.name,
      ownerUserId: s.ownerUserId,
      ownerName: owner?.name ?? null,
      balanceCents: owner?.wallet?.balanceCents ?? 0,
    };
  });
}
