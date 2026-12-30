import { loadBoostConfig } from "@/lib/boost/config";
import { campaignGoal } from "@/lib/boost/engine";
import { isVideoUrl } from "@/lib/media";
import { prisma, withDbRetry } from "@/lib/prisma";
import { CLOSED_BAD, COMPLETED, type reportRange } from "@/lib/reports";
import {
  boostOutcome,
  boughtUnits,
  campaignResult,
  categoryDemand,
  emptyCounts,
  goalPct,
  orderedUnits,
  summarizeProducts,
  timeState,
  topProducts,
  unitPrice,
  type ProductCounts,
} from "./rules";

/** Lignes d'objectifs renvoyées au plus (les plus récentes d'abord). */
const OBJECTIVE_LIMIT = 300;

type Range = Pick<ReturnType<typeof reportRange>, "from" | "to" | "created">;

/**
 * Rapport de la demande, toute la plateforme (owner uniquement : contrôlé
 * par la route). `from` null = depuis le début, `to` null = jusqu'à maintenant.
 */
export async function loadDemandReport(range: Range, now = new Date()) {
  const [products, objectives] = await Promise.all([
    loadProducts(range.created),
    loadObjectives(range, now),
  ]);
  return { ...products, objectives };
}

async function loadProducts(created: Range["created"]) {
  const paidAt = created ?? { not: null };

  const [likeGroups, orderGroups, dealGroups, dealBoughtGroups] = await Promise.all([
    withDbRetry(() =>
      prisma.productLike.groupBy({
        by: ["productId"],
        where: { createdAt: created },
        _count: { _all: true },
      }),
    ),
    // Prix normal : commandes catalogue, hors celles nées d'un ShipDeal.
    withDbRetry(() =>
      prisma.order.groupBy({
        by: ["productId", "status"],
        where: {
          createdAt: created,
          purchaseType: "REAL_STOCK",
          shipDeal: { is: null },
          status: { notIn: CLOSED_BAD },
        },
        _count: { _all: true },
        _sum: { quantity: true, productCents: true },
      }),
    ),
    // ShipDeal : offres payées (en stock ou précommande), encore valables.
    withDbRetry(() =>
      prisma.shipDeal.groupBy({
        by: ["productId"],
        where: { status: "PAID", paidAt },
        _count: { _all: true },
        _sum: { quantity: true, totalCents: true, shippingCents: true },
        _avg: { publicPriceCents: true, discountPercent: true },
      }),
    ),
    withDbRetry(() =>
      prisma.shipDeal.groupBy({
        by: ["productId"],
        where: {
          status: "PAID",
          paidAt,
          OR: [
            { completedAt: { not: null } },
            { order: { is: { status: { in: COMPLETED } } } },
          ],
        },
        _sum: { quantity: true },
      }),
    ),
  ]);

  const counts = new Map<string, ProductCounts>();
  const row = (productId: string) => {
    let current = counts.get(productId);
    if (!current) {
      current = emptyCounts(productId);
      counts.set(productId, current);
    }
    return current;
  };

  for (const g of likeGroups) row(g.productId).likes = g._count._all;
  for (const g of orderGroups) {
    const r = row(g.productId);
    const units = g._sum.quantity ?? g._count._all;
    r.normalOrders += g._count._all;
    r.normalUnits += units;
    r.normalCents += g._sum.productCents ?? 0;
    if (COMPLETED.includes(g.status)) r.normalBoughtUnits += units;
  }
  for (const g of dealGroups) {
    const r = row(g.productId);
    r.deals = g._count._all;
    r.dealUnits = g._sum.quantity ?? g._count._all;
    r.dealCents = Math.max(0, (g._sum.totalCents ?? 0) - (g._sum.shippingCents ?? 0));
    r.dealPublicUnitCents =
      g._avg.publicPriceCents != null ? Math.round(g._avg.publicPriceCents) : null;
    r.dealDiscountPct =
      g._avg.discountPercent != null
        ? Math.round(Number(g._avg.discountPercent) * 10) / 10
        : null;
  }
  for (const g of dealBoughtGroups) row(g.productId).dealBoughtUnits = g._sum.quantity ?? 0;

  const ids = [...counts.keys()];
  const meta = ids.length
    ? await withDbRetry(() =>
        prisma.product.findMany({
          where: { id: { in: ids } },
          select: { id: true, category: true, currency: true },
        }),
      )
    : [];
  const metaOf = new Map(meta.map((m) => [m.id, m]));
  const all = ids
    .filter((id) => metaOf.has(id))
    .map((id) => ({
      ...counts.get(id)!,
      category: metaOf.get(id)!.category,
      currency: metaOf.get(id)!.currency,
    }));

  const top = topProducts(all);
  const details = top.length
    ? await withDbRetry(() =>
        prisma.product.findMany({
          where: { id: { in: top.map((t) => t.productId) } },
          select: {
            id: true,
            title: true,
            priceCents: true,
            status: true,
            images: true,
            shop: { select: { name: true } },
          },
        }),
      )
    : [];
  const detailOf = new Map(details.map((d) => [d.id, d]));

  return {
    summary: summarizeProducts(all),
    categories: categoryDemand(all),
    products: top.flatMap((c) => {
      const d = detailOf.get(c.productId);
      const m = metaOf.get(c.productId);
      if (!d || !m) return [];
      return [
        {
          id: d.id,
          title: d.title,
          shopName: d.shop.name,
          image: d.images.find((url) => !isVideoUrl(url)) ?? null,
          category: m.category,
          currency: m.currency,
          status: d.status,
          /** Prix catalogue actuel. */
          priceCents: d.priceCents,
          likes: c.likes,
          ordered: orderedUnits(c),
          bought: boughtUnits(c),
          normal: {
            orders: c.normalOrders,
            units: c.normalUnits,
            bought: c.normalBoughtUnits,
            cents: c.normalCents,
            unitCents: unitPrice(c.normalCents, c.normalUnits),
          },
          deal: {
            deals: c.deals,
            units: c.dealUnits,
            bought: c.dealBoughtUnits,
            cents: c.dealCents,
            unitCents: unitPrice(c.dealCents, c.dealUnits),
            publicUnitCents: c.dealPublicUnitCents,
            discountPct: c.dealDiscountPct,
          },
        },
      ];
    }),
  };
}

async function loadObjectives({ from, to, created }: Range, now: Date) {
  const endsSince = from ? { endsAt: { gte: from } } : {};
  // Un jour passé ne montre pas ce qui a commencé après lui.
  const begun = to && to < now ? { lt: to } : { lte: now };

  const [boosts, campaigns, challenges, cfg] = await Promise.all([
    withDbRetry(() =>
      prisma.shopBoost.findMany({
        where: { startsAt: begun, ...endsSince },
        orderBy: { startsAt: "desc" },
        take: OBJECTIVE_LIMIT + 1,
        select: {
          id: true,
          objective: true,
          goalImpressions: true,
          days: true,
          impressions: true,
          reach: true,
          clicks: true,
          orders: true,
          confirmedOrders: true,
          revenueCents: true,
          budgetCents: true,
          currency: true,
          source: true,
          status: true,
          startsAt: true,
          endsAt: true,
          product: { select: { title: true } },
          shop: { select: { name: true } },
        },
      }),
    ),
    withDbRetry(() =>
      prisma.brandCampaign.findMany({
        where: {
          status: { in: ["ACTIVE", "PAUSED", "ENDED"] },
          createdAt: begun,
          ...(from
            ? { OR: [{ endsAt: { gte: from } }, { endsAt: null, status: { not: "ENDED" } }] }
            : {}),
        },
        orderBy: { createdAt: "desc" },
        take: OBJECTIVE_LIMIT + 1,
        select: {
          id: true,
          title: true,
          kind: true,
          objective: true,
          status: true,
          budgetCents: true,
          currency: true,
          startsAt: true,
          endsAt: true,
          impressions: true,
          clicks: true,
          conversions: true,
        },
      }),
    ),
    withDbRetry(() =>
      prisma.dailyChallenge.findMany({
        where: { programmed: true, startsAt: begun, ...endsSince },
        orderBy: { startsAt: "desc" },
        take: OBJECTIVE_LIMIT + 1,
        select: {
          id: true,
          title: true,
          category: true,
          city: true,
          startsAt: true,
          endsAt: true,
          completions: true,
          product: { select: { title: true } },
          sponsorCampaign: { select: { title: true } },
        },
      }),
    ),
    loadBoostConfig(),
  ]);

  const challengeRows = challenges.slice(0, OBJECTIVE_LIMIT);
  const joined = challengeRows.length
    ? await withDbRetry(() =>
        prisma.challengeCompletion.groupBy({
          by: ["challengeId"],
          where: {
            challengeId: { in: challengeRows.map((c) => c.id) },
            createdAt: created,
          },
          _count: { _all: true },
        }),
      )
    : [];
  const joinedOf = new Map(joined.map((j) => [j.challengeId, j._count._all]));

  const boostRows = boosts.slice(0, OBJECTIVE_LIMIT).map((b) => {
    const goal = campaignGoal(b, cfg);
    return {
      id: b.id,
      productTitle: b.product.title,
      shopName: b.shop.name,
      objective: b.objective,
      source: b.source,
      status: b.status,
      outcome: boostOutcome({ ...b, goal }, now),
      goalImpressions: goal,
      impressions: b.impressions,
      progressPct: goalPct(b.impressions, goal),
      reach: b.reach,
      clicks: b.clicks,
      orders: b.orders,
      confirmedOrders: b.confirmedOrders,
      revenueCents: b.revenueCents,
      budgetCents: b.budgetCents,
      currency: b.currency,
      startsAt: b.startsAt.toISOString(),
      endsAt: b.endsAt.toISOString(),
    };
  });

  const campaignRows = campaigns.slice(0, OBJECTIVE_LIMIT).map((c) => ({
    id: c.id,
    title: c.title,
    kind: c.kind,
    status: c.status,
    state: c.status === "ENDED" ? ("ended" as const) : timeState(c.startsAt, c.endsAt, now),
    ...campaignResult(c),
    impressions: c.impressions,
    clicks: c.clicks,
    conversions: c.conversions,
    budgetCents: c.budgetCents,
    currency: c.currency,
    startsAt: c.startsAt?.toISOString() ?? null,
    endsAt: c.endsAt?.toISOString() ?? null,
  }));

  const challengeOut = challengeRows.map((c) => ({
    id: c.id,
    title: c.title,
    category: c.category,
    city: c.city,
    state: timeState(c.startsAt, c.endsAt, now),
    /** Challengeurs inscrits sur la période (total : `totalParticipants`). */
    participants: joinedOf.get(c.id) ?? 0,
    totalParticipants: c.completions,
    productTitle: c.product?.title ?? null,
    sponsorTitle: c.sponsorCampaign?.title ?? null,
    startsAt: c.startsAt.toISOString(),
    endsAt: c.endsAt.toISOString(),
  }));

  const countBy = <T extends string>(values: T[]) =>
    values.reduce<Record<string, number>>((acc, v) => {
      acc[v] = (acc[v] ?? 0) + 1;
      return acc;
    }, {});

  const boostCounts = countBy(boostRows.map((b) => b.outcome));
  const challengeCounts = countBy(challengeOut.map((c) => c.state));

  return {
    boosts: {
      summary: {
        total: boostRows.length,
        reached: boostCounts.reached ?? 0,
        running: boostCounts.running ?? 0,
        missed: boostCounts.missed ?? 0,
        suspended: boostCounts.suspended ?? 0,
        orders: boostRows.reduce((a, b) => a + b.orders, 0),
      },
      rows: boostRows,
      truncated: boosts.length > OBJECTIVE_LIMIT,
    },
    campaigns: {
      summary: {
        total: campaignRows.length,
        running: campaignRows.filter((c) => c.state === "running").length,
        impressions: campaignRows.reduce((a, c) => a + c.impressions, 0),
        clicks: campaignRows.reduce((a, c) => a + c.clicks, 0),
        conversions: campaignRows.reduce((a, c) => a + c.conversions, 0),
      },
      rows: campaignRows,
      truncated: campaigns.length > OBJECTIVE_LIMIT,
    },
    challenges: {
      summary: {
        total: challengeOut.length,
        running: challengeCounts.running ?? 0,
        ended: challengeCounts.ended ?? 0,
        participants: challengeOut.reduce((a, c) => a + c.participants, 0),
      },
      rows: challengeOut,
      truncated: challenges.length > OBJECTIVE_LIMIT,
    },
  };
}

export type DemandReport = Awaited<ReturnType<typeof loadDemandReport>>;
