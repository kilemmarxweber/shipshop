/**
 * Moteur de diffusion ShipBoost — logique pure (aucun accès base), testée
 * dans engine.test.ts. La couche base (serve.ts) charge les campagnes
 * actives (cache), l'historique du visiteur, puis appelle planSponsoredSlots.
 *
 * Pour chaque emplacement sponsorisé d'une page de fil :
 *   1. campagnes actives, produit disponible, pas la boutique du visiteur ;
 *   2. zone (geo.ts) — élargissement de secours seulement si en retard ;
 *   3. historique du visiteur : écart de réapparition (5–10 contenus par
 *      défaut, adapté), plafonds jour / total ;
 *   4. pas deux boosts de suite de la même boutique, catégories variées ;
 *   5. tirage pondéré : zone × pacing × priorité × fraîcheur × pertinence,
 *      d'où une rotation équitable sans monopole.
 */
import type { BoostConfig } from "@/lib/boost/config";
import { categoryFilter } from "@/lib/categories";
import { matchBoostZone, type BoostGeoTarget, type ViewerZone } from "@/lib/boost/geo";

export type BoostCampaign = BoostGeoTarget & {
  id: string;
  productId: string;
  shopId: string;
  ownerUserId: string | null;
  category: string | null;
  priority: number;
  days: number;
  goalImpressions: number | null;
  impressions: number;
  startsAt: Date;
  endsAt: Date;
  status: string;
};

export type ExposureState = {
  boostId: string;
  served: number;
  impressions: number;
  lastPosition: number | null;
  nextGap: number;
  dayKey: string | null;
  dayServed: number;
  dayImpressions: number;
};

export function campaignGoal(c: Pick<BoostCampaign, "goalImpressions" | "days">, cfg: BoostConfig) {
  if (c.goalImpressions && c.goalImpressions > 0) return c.goalImpressions;
  return Math.max(100, Math.round(Math.max(1, c.days) * cfg.goalPerDay));
}

export type Pacing = {
  goal: number;
  elapsed: number;
  expected: number;
  /** impressions réalisées / impressions attendues à cet instant */
  ratio: number;
  progress: number;
  factor: number;
  behind: boolean;
  goalReached: boolean;
};

/**
 * Pacing : diffusion répartie sur toute la durée. En retard → accélère ;
 * en avance ou proche de l'objectif → ralentit ; objectif atteint → arrêt
 * (ou presque, si l'admin a désactivé l'arrêt automatique).
 */
export function pacingFor(c: BoostCampaign, now: Date, cfg: BoostConfig): Pacing {
  const goal = campaignGoal(c, cfg);
  const span = Math.max(60_000, c.endsAt.getTime() - c.startsAt.getTime());
  const elapsed = Math.min(1, Math.max(0, (now.getTime() - c.startsAt.getTime()) / span));
  // Petit volant de départ : la première heure n'est jamais jugée « en avance ».
  const expected = Math.max(1, goal * elapsed, goal * 0.01);
  const ratio = c.impressions / expected;
  const progress = c.impressions / goal;
  const goalReached = c.impressions >= goal;
  let factor: number;
  if (goalReached) factor = cfg.stopOnGoal ? 0 : 0.05;
  else if (ratio < 0.8) {
    factor = 1 + (cfg.pacingBehindBoost - 1) * Math.min(1, (0.8 - ratio) / 0.6);
  } else if (ratio <= 1.15) factor = 1;
  else if (ratio <= 1.5) factor = cfg.pacingAheadSlow;
  else factor = cfg.pacingFarAheadSlow;
  if (!goalReached && progress >= 0.9) factor *= 0.6;
  const behind = elapsed >= cfg.fallbackAfterElapsed && ratio < cfg.fallbackBehindRatio;
  return { goal, elapsed, expected, ratio, progress, factor, behind, goalReached };
}

/** Écart de réapparition, dans [reappearMin, reappearMax] : s'allonge avec les
 * répétitions, se raccourcit quand la campagne est en retard. */
export function reappearGap(
  cfg: BoostConfig,
  input: { repeat: number; behind: boolean; rand: number },
) {
  const span = cfg.reappearMax - cfg.reappearMin;
  let gap = cfg.reappearMin + input.rand * span;
  gap += span * 0.5 * Math.min(1, input.repeat / 6);
  if (input.behind) gap -= span * 0.3;
  return Math.round(Math.min(cfg.reappearMax, Math.max(cfg.reappearMin, gap)));
}

export type EligibilityBlock = "gap" | "day_cap" | "total_cap" | null;

export function exposureBlock(
  e: ExposureState | undefined,
  absPos: number,
  today: string,
  cfg: BoostConfig,
): EligibilityBlock {
  if (!e) return null;
  if (e.impressions >= cfg.maxImpressionsTotal) return "total_cap";
  if (
    e.dayKey === today &&
    (e.dayServed >= cfg.maxServedPerDay || e.dayImpressions >= cfg.maxImpressionsPerDay)
  ) {
    return "day_cap";
  }
  if (e.lastPosition !== null && absPos - e.lastPosition < Math.max(1, e.nextGap)) {
    return "gap";
  }
  return null;
}

export type SlotPick = {
  /** Index d'insertion dans la page fusionnée */
  index: number;
  /** Position absolue dans le fil de ce visiteur */
  position: number;
  campaign: BoostCampaign;
  /** Contenus parcourus depuis l'apparition précédente (-1 = première) */
  since: number;
  repeat: number;
  nextGap: number;
  geoLevel: string;
};

export type PlanInput = {
  now: Date;
  today: string;
  cfg: BoostConfig;
  campaigns: BoostCampaign[];
  viewer: ViewerZone & { userId: string | null };
  exposures: Map<string, ExposureState>;
  /** Position du fil du visiteur avant cette page */
  basePosition: number;
  /** Cartes organiques de la page (ordre d'affichage) */
  organic: { id: string; shopId: string; category: string | null }[];
  category: string | null;
  tasteCategories?: ReadonlySet<string>;
  rand?: () => number;
};

export type ScoredCampaign = {
  campaign: BoostCampaign;
  geoScore: number;
  geoLevel: string;
  pacing: Pacing;
};

/** Campagnes servables pour ce visiteur, indépendamment de la position. */
export function scoreCampaigns(input: PlanInput): ScoredCampaign[] {
  const { cfg, now } = input;
  const onPage = new Set(input.organic.map((p) => p.id));
  const out: ScoredCampaign[] = [];
  for (const c of input.campaigns) {
    if (c.status !== "ACTIVE") continue;
    if (c.startsAt > now || c.endsAt <= now) continue;
    if (input.viewer.userId && c.ownerUserId === input.viewer.userId) continue;
    if (onPage.has(c.productId)) continue;
    if (input.category && !categoryFilter(input.category).includes(c.category ?? "")) continue;
    const pacing = pacingFor(c, now, cfg);
    if (pacing.factor <= 0) continue;
    const widen = cfg.geoFallback && !c.geoStrict;
    const geo = matchBoostZone(c, input.viewer, {
      // Niveau fin inconnu chez le visiteur : accepté (poids réduit) tant que
      // la campagne n'est pas en avance — jamais pour une zone stricte.
      allowPartial: widen && pacing.ratio < 1,
      // Autre commune de la même ville : seulement si l'audience manque.
      allowFallback: widen && pacing.behind,
    });
    if (!geo.ok) continue;
    out.push({ campaign: c, geoScore: geo.score, geoLevel: geo.level, pacing });
  }
  return out;
}

function weightedPick<T>(items: T[], weight: (item: T) => number, rand: () => number) {
  let total = 0;
  const weights = items.map((item) => {
    const w = Math.max(0, weight(item));
    total += w;
    return w;
  });
  if (total <= 0) return null;
  let r = rand() * total;
  for (let i = 0; i < items.length; i += 1) {
    r -= weights[i]!;
    if (r <= 0) return items[i]!;
  }
  return items[items.length - 1] ?? null;
}

/** Emplacements sponsorisés d'une page (indices dans la page fusionnée). */
export function slotIndexes(pageLength: number, cfg: BoostConfig) {
  if (pageLength < 3 || cfg.maxPerPage <= 0) return [];
  const count = Math.min(cfg.maxPerPage, Math.max(1, Math.floor(pageLength / cfg.slotEvery)));
  const out: number[] = [];
  for (let k = 0; k < count; k += 1) {
    // Chaque insertion décale la suite : index dans la page fusionnée.
    const index = cfg.firstSlot + k * cfg.slotEvery;
    if (index > pageLength + k) break;
    out.push(index);
  }
  return out;
}

export function planSponsoredSlots(input: PlanInput): SlotPick[] {
  const rand = input.rand ?? Math.random;
  const { cfg } = input;
  const scored = scoreCampaigns(input);
  if (!scored.length) return [];
  const slots = slotIndexes(input.organic.length, cfg);
  const picks: SlotPick[] = [];
  const usedBoosts = new Set<string>();
  const usedProducts = new Set<string>();
  // Simulation de la page fusionnée pour connaître les voisins de chaque slot.
  const merged: { shopId: string; category: string | null }[] = input.organic.map((p) => ({
    shopId: p.shopId,
    category: p.category,
  }));

  for (const index of slots) {
    const position = input.basePosition + index;
    const prev = picks[picks.length - 1];
    const before = merged[index - 1];
    const after = merged[index];
    const eligible = scored.filter((s) => {
      const c = s.campaign;
      if (usedBoosts.has(c.id) || usedProducts.has(c.productId)) return false;
      // Pas deux boosts consécutifs de la même boutique.
      if (prev && prev.campaign.shopId === c.shopId) return false;
      return exposureBlock(input.exposures.get(c.id), position, input.today, cfg) === null;
    });
    const pick = weightedPick(
      eligible,
      (s) => {
        const c = s.campaign;
        const e = input.exposures.get(c.id);
        let w = s.geoScore * s.pacing.factor * Math.max(0.1, c.priority);
        // Fraîcheur : ce visiteur l'a peu vue → plus de chances.
        w *= 1 / (1 + 0.5 * (e?.impressions ?? 0));
        // Diversité : même catégorie que le boost précédent → moitié moins.
        if (prev && prev.campaign.category && prev.campaign.category === c.category) w *= 0.5;
        // Voisin organique de la même boutique → évité autant que possible.
        if (before?.shopId === c.shopId || after?.shopId === c.shopId) w *= 0.3;
        if (c.category && input.tasteCategories?.has(c.category)) w *= 1.25;
        return w;
      },
      rand,
    );
    if (!pick) continue;
    const c = pick.campaign;
    const e = input.exposures.get(c.id);
    const repeat = (e?.served ?? 0) + 1;
    picks.push({
      index,
      position,
      campaign: c,
      since: e?.lastPosition != null ? position - e.lastPosition : -1,
      repeat,
      nextGap: reappearGap(cfg, { repeat, behind: pick.pacing.behind, rand: rand() }),
      geoLevel: pick.geoLevel,
    });
    usedBoosts.add(c.id);
    usedProducts.add(c.productId);
    merged.splice(index, 0, { shopId: c.shopId, category: c.category });
  }
  return picks;
}
