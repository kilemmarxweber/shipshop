/**
 * Rapport de la demande (owner) — règles pures, testées sans base :
 *   node --import tsx src/lib/demand-report/rules.test.ts
 *
 * « Commandé » = payé sur la période (hors annulé / remboursé).
 * « Acheté » = reçu par le client (livré ou retiré).
 * Prix normal = commande catalogue ; ShipDeal = offre négociée payée
 * (en stock ou précommande), comptée depuis l'offre elle-même.
 */

export type ProductCounts = {
  productId: string;
  likes: number;
  /** Prix normal : commandes, unités commandées / reçues, montant articles. */
  normalOrders: number;
  normalUnits: number;
  normalBoughtUnits: number;
  normalCents: number;
  /** ShipDeal : offres payées, unités, montant négocié (hors livraison). */
  deals: number;
  dealUnits: number;
  dealBoughtUnits: number;
  dealCents: number;
  /** Prix public moyen (instantané à l'offre) et remise moyenne en %. */
  dealPublicUnitCents: number | null;
  dealDiscountPct: number | null;
};

export function emptyCounts(productId: string): ProductCounts {
  return {
    productId,
    likes: 0,
    normalOrders: 0,
    normalUnits: 0,
    normalBoughtUnits: 0,
    normalCents: 0,
    deals: 0,
    dealUnits: 0,
    dealBoughtUnits: 0,
    dealCents: 0,
    dealPublicUnitCents: null,
    dealDiscountPct: null,
  };
}

export const orderedUnits = (c: ProductCounts) => c.normalUnits + c.dealUnits;
export const boughtUnits = (c: ProductCounts) =>
  c.normalBoughtUnits + c.dealBoughtUnits;

/** Prix unitaire moyen payé ; null sans unité. */
export function unitPrice(cents: number, units: number) {
  return units > 0 ? Math.round(cents / units) : null;
}

export type RankMetric = "likes" | "ordered" | "bought" | "shipdeal";

const METRIC: Record<RankMetric, (c: ProductCounts) => number> = {
  likes: (c) => c.likes,
  ordered: orderedUnits,
  bought: boughtUnits,
  shipdeal: (c) => c.dealUnits,
};

/**
 * Les N premiers de chaque classement (aimés, commandés, achetés, ShipDeal),
 * réunis sans doublon : l'app trie ensuite sans nouvel appel.
 * Un produit à 0 dans un classement n'y entre pas.
 */
export function topProducts(rows: ProductCounts[], perMetric = 25) {
  const keep = new Map<string, ProductCounts>();
  for (const metric of Object.keys(METRIC) as RankMetric[]) {
    const value = METRIC[metric];
    rows
      .filter((row) => value(row) > 0)
      .sort((a, b) => value(b) - value(a) || orderedUnits(b) - orderedUnits(a))
      .slice(0, perMetric)
      .forEach((row) => keep.set(row.productId, row));
  }
  return [...keep.values()].sort(
    (a, b) => orderedUnits(b) - orderedUnits(a) || b.likes - a.likes,
  );
}

/** Montants par devise : jamais d'addition USD + CDF. */
export type MoneyByCurrency = { currency: string; normalCents: number; dealCents: number }[];

export function summarizeProducts(
  rows: (ProductCounts & { currency: string })[],
) {
  const money = new Map<string, { normalCents: number; dealCents: number }>();
  let likes = 0;
  let normalOrders = 0;
  let normalUnits = 0;
  let normalBoughtUnits = 0;
  let deals = 0;
  let dealUnits = 0;
  let dealBoughtUnits = 0;
  let discountSum = 0;
  let discountWeight = 0;
  let likedNotOrdered = 0;
  for (const row of rows) {
    likes += row.likes;
    normalOrders += row.normalOrders;
    normalUnits += row.normalUnits;
    normalBoughtUnits += row.normalBoughtUnits;
    deals += row.deals;
    dealUnits += row.dealUnits;
    dealBoughtUnits += row.dealBoughtUnits;
    if (row.dealDiscountPct != null && row.deals > 0) {
      discountSum += row.dealDiscountPct * row.deals;
      discountWeight += row.deals;
    }
    if (row.likes > 0 && orderedUnits(row) === 0) likedNotOrdered += 1;
    const m = money.get(row.currency) ?? { normalCents: 0, dealCents: 0 };
    m.normalCents += row.normalCents;
    m.dealCents += row.dealCents;
    money.set(row.currency, m);
  }
  const units = normalUnits + dealUnits;
  return {
    likes,
    normalOrders,
    normalUnits,
    normalBoughtUnits,
    deals,
    dealUnits,
    dealBoughtUnits,
    /** Part des unités commandées via ShipDeal, en %. */
    dealSharePct: units > 0 ? Math.round((dealUnits / units) * 100) : 0,
    dealDiscountPct:
      discountWeight > 0 ? Math.round((discountSum / discountWeight) * 10) / 10 : null,
    /** Produits aimés sur la période mais jamais commandés. */
    likedNotOrdered,
    money: [...money.entries()]
      .map(([currency, m]) => ({ currency, ...m }))
      .filter((m) => m.normalCents > 0 || m.dealCents > 0)
      .sort((a, b) => b.normalCents + b.dealCents - (a.normalCents + a.dealCents)) as MoneyByCurrency,
  };
}

/** Besoins par catégorie : où vont les likes et les commandes. */
export function categoryDemand(
  rows: (ProductCounts & { category: string })[],
  limit = 8,
) {
  const byCategory = new Map<string, { likes: number; ordered: number; dealUnits: number }>();
  for (const row of rows) {
    const key = row.category.trim() || "Autre";
    const cat = byCategory.get(key) ?? { likes: 0, ordered: 0, dealUnits: 0 };
    cat.likes += row.likes;
    cat.ordered += orderedUnits(row);
    cat.dealUnits += row.dealUnits;
    byCategory.set(key, cat);
  }
  return [...byCategory.entries()]
    .map(([category, v]) => ({ category, ...v }))
    .filter((v) => v.likes > 0 || v.ordered > 0)
    .sort((a, b) => b.ordered - a.ordered || b.likes - a.likes)
    .slice(0, limit);
}

// ─── Objectifs ───

export type BoostOutcome = "reached" | "running" | "missed" | "suspended";

/**
 * Boost : objectif = impressions visibles (estimation, jamais garantie).
 * Atteint dès que les impressions comptées couvrent l'objectif.
 */
export function boostOutcome(
  boost: { impressions: number; goal: number; status: string; endsAt: Date },
  now: Date,
): BoostOutcome {
  if (boost.goal > 0 && boost.impressions >= boost.goal) return "reached";
  if (boost.status === "SUSPENDED") return "suspended";
  if (boost.status === "COMPLETED" || boost.endsAt.getTime() <= now.getTime()) {
    return "missed";
  }
  return "running";
}

export function goalPct(done: number, goal: number) {
  if (goal <= 0) return 0;
  return Math.min(100, Math.round((done / goal) * 100));
}

export type CampaignObjective = "DISCOVERY" | "ENGAGEMENT" | "CONVERSION";

/**
 * Pub : pas d'objectif chiffré à la création. On rend la mesure qui
 * correspond à son objectif (découverte → impressions, engagement → clics,
 * conversion → conversions) et les taux, sans inventer de cible.
 */
export function campaignResult(c: {
  objective: string;
  impressions: number;
  clicks: number;
  conversions: number;
}) {
  const objective: CampaignObjective =
    c.objective === "ENGAGEMENT" || c.objective === "CONVERSION"
      ? c.objective
      : "DISCOVERY";
  const main =
    objective === "CONVERSION"
      ? c.conversions
      : objective === "ENGAGEMENT"
        ? c.clicks
        : c.impressions;
  const rate = (part: number, whole: number) =>
    whole > 0 ? Math.round((part / whole) * 1000) / 10 : 0;
  return {
    objective,
    main,
    ctrPct: rate(c.clicks, c.impressions),
    conversionPct: rate(c.conversions, c.clicks),
  };
}

export type TimeState = "upcoming" | "running" | "ended";

export function timeState(
  startsAt: Date | null,
  endsAt: Date | null,
  now: Date,
): TimeState {
  if (startsAt && startsAt.getTime() > now.getTime()) return "upcoming";
  if (endsAt && endsAt.getTime() <= now.getTime()) return "ended";
  return "running";
}
