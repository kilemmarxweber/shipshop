/**
 * Résumé d'une campagne ShipBoost pour le vendeur et l'admin : chiffres
 * mesurés + estimation de fin clairement marquée « non garantie ».
 */
import type { BoostConfig } from "@/lib/boost/config";
import { campaignGoal, pacingFor } from "@/lib/boost/engine";
import { boostTargetLabel } from "@/lib/boost/geo";

export type CampaignRow = {
  id: string;
  productId: string;
  shopId: string;
  budgetCents: number;
  currency: string;
  days: number;
  startsAt: Date;
  endsAt: Date;
  endedAt: Date | null;
  status: string;
  statusReason: string | null;
  objective: string;
  goalImpressions: number | null;
  priority: number;
  geoStrict: boolean;
  served: number;
  impressions: number;
  reach: number;
  clicks: number;
  likes: number;
  favorites: number;
  shares: number;
  comments: number;
  shopVisits: number;
  productViews: number;
  sheetVisits: number;
  sheetSec: number;
  addToCarts: number;
  orders: number;
  confirmedOrders: number;
  cancelledOrders: number;
  revenueCents: number;
  source: string;
  targetCountry: string | null;
  targetProvince: string | null;
  targetCity: string | null;
  targetCommune: string | null;
  targetQuartier: string | null;
  targetAvenue: string | null;
  targetLat: number | null;
  targetLng: number | null;
  targetRadiusKm: number | null;
};

/** Onglet du tableau de bord vendeur. */
export function campaignBucket(status: string) {
  if (status === "COMPLETED") return "ended" as const;
  if (status === "SUSPENDED" || status === "PAUSED") return "suspended" as const;
  return "active" as const;
}

export function summarizeCampaign(
  row: CampaignRow,
  cfg: BoostConfig,
  now: Date,
  recentPerHour?: number | null,
) {
  const goal = campaignGoal(row, cfg);
  const pacing = pacingFor(
    { ...row, ownerUserId: null, category: null },
    now,
    cfg,
  );
  const finished = row.status === "COMPLETED";
  const remainingMs = Math.max(0, row.endsAt.getTime() - now.getTime());
  const elapsedMs = Math.max(1, now.getTime() - row.startsAt.getTime());
  // Rythme récent (24 h) si connu, sinon moyenne depuis le début.
  const perHour =
    recentPerHour != null && recentPerHour > 0
      ? recentPerHour
      : (row.impressions / elapsedMs) * 3_600_000;
  const projected = finished
    ? row.impressions
    : Math.min(goal, Math.round(row.impressions + perHour * (remainingMs / 3_600_000)));
  const budgetConsumed = finished
    ? row.budgetCents
    : Math.round(row.budgetCents * pacing.elapsed);
  return {
    id: row.id,
    productId: row.productId,
    shopId: row.shopId,
    zone: boostTargetLabel(row),
    geoStrict: row.geoStrict,
    objective: row.objective,
    status: row.status,
    statusReason: row.statusReason,
    bucket: campaignBucket(row.status),
    source: row.source,
    startsAt: row.startsAt.toISOString(),
    endsAt: row.endsAt.toISOString(),
    endedAt: row.endedAt?.toISOString() ?? null,
    days: row.days,
    currency: row.currency,
    budgetCents: row.budgetCents,
    budgetConsumedCents: budgetConsumed,
    budgetRemainingCents: Math.max(0, row.budgetCents - budgetConsumed),
    goal,
    measured: {
      opportunities: row.served,
      impressions: row.impressions,
      reach: row.reach,
      clicks: row.clicks,
      likes: row.likes,
      favorites: row.favorites,
      shares: row.shares,
      comments: row.comments,
      shopVisits: row.shopVisits,
      productViews: row.productViews,
      avgSheetSeconds: row.sheetVisits > 0 ? Math.round(row.sheetSec / row.sheetVisits) : null,
      addToCarts: row.addToCarts,
      orders: Math.max(0, row.orders - row.cancelledOrders),
      confirmedOrders: row.confirmedOrders,
      revenueCents: row.revenueCents,
      progressPct: Math.round(pacing.progress * 1000) / 10,
      ctr: row.impressions > 0 ? row.clicks / row.impressions : 0,
    },
    /** Projection d'après le rythme actuel : jamais une garantie. */
    estimate: {
      guaranteed: false as const,
      projectedImpressions: projected,
      projectedPct: Math.round((projected / goal) * 1000) / 10,
      remainingImpressions: Math.max(0, goal - row.impressions),
      onTrack: pacing.ratio >= 0.8,
      behind: pacing.behind,
    },
    timeElapsedPct: Math.round(pacing.elapsed * 1000) / 10,
  };
}

export type CampaignSummary = ReturnType<typeof summarizeCampaign>;
