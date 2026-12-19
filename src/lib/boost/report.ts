/**
 * Rapport de campagne ShipBoost.
 *
 * Construit à partir des événements enregistrés (impressions, interactions,
 * conversions) : en cours de campagne il est « provisoire », à la fin il est
 * figé dans boost_report. Les chiffres mesurés et les estimations sont
 * séparés (`measured` / `estimates`). Aucune donnée personnelle : zones
 * agrégées, et regroupées sous « Autres zones » sous 5 visiteurs.
 */
import { prisma, withDbRetry } from "@/lib/prisma";
import { loadBoostConfig, type BoostConfig } from "@/lib/boost/config";
import { campaignGoal } from "@/lib/boost/engine";
import { boostTargetLabel } from "@/lib/boost/geo";

/** 2 : favoris séparés des « J'aime » et temps passé sur la fiche. */
export const REPORT_VERSION = 2;
const MIN_ZONE_VIEWERS = 5;

export type BoostReportData = {
  version: number;
  provisional: boolean;
  generatedAt: string;
  identification: {
    boostId: string;
    productId: string;
    productTitle: string;
    shopId: string;
    shopName: string;
    zone: string;
    geoStrict: boolean;
    objective: string;
    startsAt: string;
    endsAt: string;
    endedAt: string | null;
    status: string;
    statusReason: string | null;
    currency: string;
    budgetCents: number;
    budgetConsumedCents: number;
    goalImpressions: number;
  };
  delivery: {
    opportunities: number;
    impressions: number;
    reach: number;
    avgFrequency: number;
    avgScrollsBetween: number | null;
    visibleSeconds: number;
    productViews: number;
    /** Visites terminées de la fiche et temps passé (absents des rapports v1) */
    sheetVisits?: number;
    sheetSeconds?: number;
    avgSheetSeconds?: number | null;
    viewRateAfterImpression: number;
    zones: { label: string; impressions: number }[];
    platforms: { platform: string; impressions: number }[];
    daily: { day: string; impressions: number; clicks: number; reach: number }[];
  };
  engagement: {
    clicks: number;
    ctr: number;
    likes: number;
    /** Absent des rapports v1 */
    favorites?: number;
    shares: number;
    comments: number;
    shopVisits: number;
  };
  commerce: {
    addToCarts: number;
    orders: number;
    confirmedPurchases: number;
    cancelledOrders: number;
    abandonedCarts: number;
    attributedRevenueCents: number;
    confirmedRevenueCents: number;
    averageOrderCents: number;
    conversionRate: number;
    afterClick: number;
    afterView: number;
  };
  analysis: {
    goalReached: boolean;
    completionPct: number;
    costPerImpressionCents: number | null;
    costPerReachCents: number | null;
    costPerClickCents: number | null;
    costPerPurchaseCents: number | null;
    recommendations: string[];
  };
  /** Contrôle : compteurs de la campagne = événements enregistrés */
  consistency: { impressionsCounter: number; impressionEvents: number; ok: boolean };
};

function ratio(a: number, b: number) {
  return b > 0 ? a / b : 0;
}

function perUnit(cost: number, units: number) {
  return units > 0 ? Math.round(cost / units) : null;
}

export function recommendationsFor(input: {
  completionPct: number;
  ctr: number;
  clicks: number;
  orders: number;
  avgFrequency: number;
  geoStrict: boolean;
  hasFineZone: boolean;
  goalReached: boolean;
}) {
  const out: string[] = [];
  if (input.completionPct < 60) {
    out.push(
      input.geoStrict
        ? "Audience trop petite dans la zone stricte : désactive « zone stricte » ou cible toute la ville."
        : input.hasFineZone
          ? "Audience insuffisante dans la zone : cible la commune voisine ou toute la ville."
          : "Objectif loin d'être atteint : allonge la durée ou choisis une zone plus peuplée.",
    );
  }
  if (input.clicks >= 5 && input.ctr < 0.008) {
    out.push("Peu de clics par vue : soigne la première image ou vidéo, le titre et le prix.");
  }
  if (input.clicks >= 20 && input.orders === 0) {
    out.push(
      "Des clics mais pas de commande : vérifie le prix, le stock, la livraison et la description.",
    );
  }
  if (input.avgFrequency > 3) {
    out.push("Les mêmes clients voient souvent ton article : élargis la zone pour en toucher de nouveaux.");
  }
  if (input.goalReached && input.orders > 0) {
    out.push("Bonne campagne : reconduis-la sur la même zone pour garder le rythme.");
  }
  if (!out.length) out.push("Résultats corrects : garde la même zone et compare avec une durée plus longue.");
  return out;
}

export async function buildBoostReport(
  boostId: string,
  opts: { now?: Date; cfg?: BoostConfig } = {},
): Promise<BoostReportData | null> {
  const now = opts.now ?? new Date();
  const cfg = opts.cfg ?? (await loadBoostConfig());
  const boost = await withDbRetry(() =>
    prisma.shopBoost.findUnique({
      where: { id: boostId },
      include: {
        product: { select: { title: true } },
        shop: { select: { name: true } },
      },
    }),
  );
  if (!boost) return null;

  const [impressionEvents, platforms, zonesRaw, scrolls, convs, daily] = await Promise.all([
    prisma.boostImpression.count({ where: { boostId } }),
    prisma.boostImpression.groupBy({
      by: ["platform"],
      where: { boostId },
      _count: { _all: true },
    }),
    prisma.$queryRaw<{ city: string | null; commune: string | null; impressions: bigint; viewers: bigint }[]>`
      SELECT "zoneCity" AS city, "zoneCommune" AS commune,
             COUNT(*) AS impressions, COUNT(DISTINCT "viewer") AS viewers
      FROM "boost_impression" WHERE "boostId" = ${boostId}
      GROUP BY 1, 2 ORDER BY 3 DESC LIMIT 50`,
    prisma.boostImpression.aggregate({
      where: { boostId, scrollsSince: { not: null } },
      _avg: { scrollsSince: true },
    }),
    prisma.boostConversion.groupBy({
      by: ["status", "attribution"],
      where: { boostId },
      _count: { _all: true },
      _sum: { amountCents: true },
    }),
    prisma.boostDailyStat.findMany({
      where: { boostId },
      orderBy: { day: "asc" },
      select: { day: true, impressions: true, clicks: true, reach: true },
    }),
  ]);

  const zones: { label: string; impressions: number }[] = [];
  let other = 0;
  for (const z of zonesRaw) {
    const label = [z.city, z.commune].filter(Boolean).join(" · ") || "Zone inconnue";
    if (Number(z.viewers) < MIN_ZONE_VIEWERS) other += Number(z.impressions);
    else zones.push({ label, impressions: Number(z.impressions) });
  }
  if (other > 0) zones.push({ label: "Autres zones", impressions: other });

  const convCount = (pred: (s: string, a: string) => boolean) =>
    convs.filter((c) => pred(c.status, c.attribution)).reduce((n, c) => n + c._count._all, 0);
  const convSum = (pred: (s: string) => boolean) =>
    convs.filter((c) => pred(c.status)).reduce((n, c) => n + (c._sum.amountCents ?? 0), 0);
  const confirmed = convCount((s) => s === "CONFIRMED");
  const cancelled = convCount((s) => s === "CANCELLED");
  const ordersAll = convCount(() => true);
  const liveOrders = ordersAll - cancelled;
  const revenue = convSum((s) => s !== "CANCELLED");
  const confirmedRevenue = convSum((s) => s === "CONFIRMED");

  const goal = campaignGoal(boost, cfg);
  const finished = boost.status === "COMPLETED";
  const span = Math.max(1, boost.endsAt.getTime() - boost.startsAt.getTime());
  const elapsed = finished ? 1 : Math.min(1, Math.max(0, (now.getTime() - boost.startsAt.getTime()) / span));
  // Pack payé à la durée : consommé au prorata du temps, entier à la fin.
  const consumed = Math.round(boost.budgetCents * elapsed);
  const impressions = boost.impressions;
  const reach = boost.reach;
  const avgFrequency = Math.round(ratio(impressions, reach) * 100) / 100;
  const ctr = ratio(boost.clicks, impressions);
  const completionPct = Math.round(ratio(impressions, goal) * 1000) / 10;
  const purchasesForCost = confirmed > 0 ? confirmed : liveOrders;

  return {
    version: REPORT_VERSION,
    provisional: !finished,
    generatedAt: now.toISOString(),
    identification: {
      boostId: boost.id,
      productId: boost.productId,
      productTitle: boost.product.title,
      shopId: boost.shopId,
      shopName: boost.shop.name,
      zone: boostTargetLabel(boost),
      geoStrict: boost.geoStrict,
      objective: boost.objective,
      startsAt: boost.startsAt.toISOString(),
      endsAt: boost.endsAt.toISOString(),
      endedAt: boost.endedAt?.toISOString() ?? null,
      status: boost.status,
      statusReason: boost.statusReason,
      currency: boost.currency,
      budgetCents: boost.budgetCents,
      budgetConsumedCents: consumed,
      goalImpressions: goal,
    },
    delivery: {
      opportunities: boost.served,
      impressions,
      reach,
      avgFrequency,
      avgScrollsBetween:
        scrolls._avg.scrollsSince != null ? Math.round(scrolls._avg.scrollsSince * 10) / 10 : null,
      visibleSeconds: boost.visibleSec,
      productViews: boost.productViews,
      sheetVisits: boost.sheetVisits,
      sheetSeconds: boost.sheetSec,
      avgSheetSeconds: perUnit(boost.sheetSec, boost.sheetVisits),
      // Un clic ouvre la fiche : les deux compteurs se recoupent, on ne les additionne pas.
      viewRateAfterImpression: ratio(Math.max(boost.productViews, boost.clicks), impressions),
      zones,
      platforms: platforms.map((p) => ({ platform: p.platform, impressions: p._count._all })),
      daily,
    },
    engagement: {
      clicks: boost.clicks,
      ctr,
      likes: boost.likes,
      favorites: boost.favorites,
      shares: boost.shares,
      comments: boost.comments,
      shopVisits: boost.shopVisits,
    },
    commerce: {
      addToCarts: boost.addToCarts,
      orders: liveOrders,
      confirmedPurchases: confirmed,
      cancelledOrders: cancelled,
      abandonedCarts: Math.max(0, boost.addToCarts - ordersAll),
      attributedRevenueCents: revenue,
      confirmedRevenueCents: confirmedRevenue,
      averageOrderCents: liveOrders > 0 ? Math.round(revenue / liveOrders) : 0,
      conversionRate: ratio(liveOrders, reach),
      afterClick: convCount((s, a) => s !== "CANCELLED" && a === "CLICK"),
      afterView: convCount((s, a) => s !== "CANCELLED" && a === "VIEW"),
    },
    analysis: {
      goalReached: impressions >= goal,
      completionPct,
      costPerImpressionCents: perUnit(consumed, impressions),
      costPerReachCents: perUnit(consumed, reach),
      costPerClickCents: perUnit(consumed, boost.clicks),
      costPerPurchaseCents: perUnit(consumed, purchasesForCost),
      recommendations: recommendationsFor({
        completionPct,
        ctr,
        clicks: boost.clicks,
        orders: liveOrders,
        avgFrequency,
        geoStrict: boost.geoStrict,
        hasFineZone: Boolean(boost.targetCommune || boost.targetQuartier || boost.targetRadiusKm),
        goalReached: impressions >= goal,
      }),
    },
    consistency: {
      impressionsCounter: impressions,
      impressionEvents,
      // Les campagnes antérieures à la v2 ont des compteurs sans événements.
      ok: impressionEvents === impressions || boost.createdAt < V2_SINCE,
    },
  };
}

/** Mise en service de la v2 : avant, les compteurs n'avaient pas d'événements. */
const V2_SINCE = new Date("2026-12-18T00:00:00Z");

/** Fige le rapport d'une campagne terminée (idempotent : une ligne par campagne). */
export async function freezeBoostReport(boostId: string, cfg?: BoostConfig) {
  const data = await buildBoostReport(boostId, { cfg });
  if (!data) return null;
  await prisma.boostReport.upsert({
    where: { boostId },
    create: { boostId, data },
    update: { data, generatedAt: new Date() },
  });
  return data;
}
