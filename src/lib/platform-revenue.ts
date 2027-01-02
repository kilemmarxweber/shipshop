/**
 * Gains Kuetu Shop : regroupement des lignes `platform_fee` par source et par
 * date. La période choisit ce qu'on compte ; le pas (heure, jour, mois, année) ne fait
 * que regrouper, il ne raccourcit jamais la période.
 */
import { DAILY_MAX_DAYS } from "@/lib/day-filter";
import type { ReportPeriod } from "@/lib/reports";

type DateBucket = "day" | "month" | "year";
/** « hour » : seulement pour un jour choisi. */
export type RevenueBucket = DateBucket | "hour";

/** Familles du graphique : sept au plus, pour rester lisible. */
export const REVENUE_GROUPS: { label: string; sources: string[] }[] = [
  { label: "Commissions sur ventes", sources: ["sale"] },
  { label: "Livraisons", sources: ["shipping"] },
  { label: "Recharges et retraits", sources: ["deposit", "withdrawal", "transferExternal", "transferInternal"] },
  { label: "ShopBoost et ShopPro", sources: ["boost", "pro"] },
  { label: "Publicité", sources: ["ads"] },
  { label: "Cadeaux et billets", sources: ["gift", "ticket", "livePass", "livePassHeld"] },
  { label: "Autres", sources: ["challenges", "other"] },
];

export function groupAmounts(netBySource: Partial<Record<string, number>>) {
  return REVENUE_GROUPS.map((group) =>
    group.sources.reduce((sum, source) => sum + (netBySource[source] ?? 0), 0),
  );
}

export const REVENUE_SOURCES = [
  "deposit",
  "withdrawal",
  "transferExternal",
  "transferInternal",
  "sale",
  "shipping",
  "ticket",
  "boost",
  "pro",
  "gift",
  "ads",
  "livePass",
  "livePassHeld",
  "challenges",
  "other",
] as const;

export type RevenueSource = (typeof REVENUE_SOURCES)[number];

export const REVENUE_SOURCE_LABELS: Record<RevenueSource, string> = {
  deposit: "Recharges",
  withdrawal: "Retraits",
  transferExternal: "Envois mobile money",
  transferInternal: "Envois entre comptes",
  sale: "Commissions sur ventes",
  shipping: "Livraisons",
  ticket: "Billets",
  boost: "ShopBoost",
  pro: "Abonnements ShopPro",
  gift: "Cadeaux",
  ads: "Publicité",
  livePass: "Forfaits et rediffusions",
  livePassHeld: "Forfaits à reverser (artistes sans compte)",
  challenges: "Défis",
  other: "Autres",
};

const SOURCE_BY_KIND: Record<string, RevenueSource> = {
  DEPOSIT: "deposit",
  WITHDRAWAL: "withdrawal",
  TRANSFER_EXTERNAL: "transferExternal",
  TRANSFER_INTERNAL: "transferInternal",
  SALE: "sale",
  SHIPPING: "shipping",
  TICKET: "ticket",
  BOOST: "boost",
  PRO: "pro",
  GIFT: "gift",
  ADS: "ads",
  LIVE_PASS: "livePass",
  LIVE_PASS_HELD: "livePassHeld",
};

export const REVENUE_KINDS = [...Object.keys(SOURCE_BY_KIND), "LOSS_PENALTY"];

export function sourceFromKind(kind: string): RevenueSource {
  return SOURCE_BY_KIND[kind] ?? "other";
}

export function parseBucket(
  raw: string | null,
  period: ReportPeriod,
  from: Date | null = null,
  to: Date | null = null,
): RevenueBucket {
  if (period === "day") return "hour";
  if (raw === "day" || raw === "month" || raw === "year") return raw;
  if (period === "range" && from && to) {
    return Math.round((to.getTime() - from.getTime()) / 86_400_000) > DAILY_MAX_DAYS ? "month" : "day";
  }
  return period === "all" ? "month" : "day";
}

const MONTHS = ["Jan", "Fév", "Mar", "Avr", "Mai", "Jun", "Jul", "Aoû", "Sep", "Oct", "Nov", "Déc"];

/** Heures d'un jour choisi, comptées depuis minuit chez l'utilisateur. */
export const DAY_HOURS = Array.from({ length: 24 }, (_, hour) => {
  const label = `${String(hour).padStart(2, "0")}h`;
  return { key: label, label };
});

export function hourOf(date: Date, dayStart: Date) {
  return Math.floor((date.getTime() - dayStart.getTime()) / 3_600_000);
}

export function hourKey(date: Date, dayStart: Date) {
  return DAY_HOURS[hourOf(date, dayStart)]?.key ?? "";
}

export function seriesKey(date: Date, bucket: DateBucket) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  if (bucket === "day") return `${y}-${m}-${String(date.getDate()).padStart(2, "0")}`;
  if (bucket === "month") return `${y}-${m}`;
  return String(y);
}

export function seriesLabel(key: string, bucket: DateBucket) {
  if (bucket === "year") return key;
  const [y, m, d] = key.split("-");
  const month = MONTHS[Number(m) - 1] ?? m;
  return bucket === "month" ? `${month} ${y}` : `${Number(d)} ${month}`;
}

/** Toutes les dates entre le début et aujourd'hui, pour que les trous restent visibles. */
export function seriesKeys(from: Date, to: Date, bucket: DateBucket) {
  const cursor = new Date(from);
  cursor.setHours(0, 0, 0, 0);
  if (bucket !== "day") cursor.setDate(1);
  if (bucket === "year") cursor.setMonth(0);
  const last = seriesKey(to, bucket);
  const keys: string[] = [];
  for (let i = 0; i < 1000; i += 1) {
    const key = seriesKey(cursor, bucket);
    if (key > last) break;
    keys.push(key);
    if (bucket === "day") cursor.setDate(cursor.getDate() + 1);
    else if (bucket === "month") cursor.setMonth(cursor.getMonth() + 1);
    else cursor.setFullYear(cursor.getFullYear() + 1);
  }
  return keys;
}

export type RevenueFee = {
  kind: string;
  amountCents: number;
  amountUsdCents: number;
  grossFeeCents: number;
  providerCostCents: number;
  netAmountCents: number;
  partnerShareCents: number;
  createdAt: Date;
};

/** Montants en USD : `amountUsdCents` porte le taux du jour de l'encaissement. */
export function feeUsd(f: RevenueFee) {
  const scale = f.amountCents > 0 ? f.amountUsdCents / f.amountCents : 1;
  return {
    gross: f.grossFeeCents > 0 ? Math.round(f.grossFeeCents * scale) : f.amountUsdCents,
    provider: Math.round((f.providerCostCents || 0) * scale),
    net: f.netAmountCents > 0 ? Math.round(f.netAmountCents * scale) : f.amountUsdCents,
    partner: Math.round((f.partnerShareCents || 0) * scale),
  };
}

const emptyAmounts = () => ({
  grossUsdCents: 0,
  providerCostUsdCents: 0,
  shipshopNetUsdCents: 0,
  partnerShareUsdCents: 0,
  count: 0,
});

type Amounts = ReturnType<typeof emptyAmounts>;

function add(row: Amounts, usd: ReturnType<typeof feeUsd>) {
  row.grossUsdCents += usd.gross;
  row.providerCostUsdCents += usd.provider;
  row.shipshopNetUsdCents += usd.net;
  row.partnerShareUsdCents += usd.partner;
  row.count += 1;
}

export function aggregateRevenue(
  fees: RevenueFee[],
  /**
   * `to` exclu : fin d'une période libre. `tz` : décalage de l'appareil, pour
   * ranger une période libre dans les jours de l'utilisateur.
   */
  opts: { bucket: RevenueBucket; from: Date | null; to?: Date | null; tz?: number; now?: Date },
) {
  const now = opts.now ?? new Date();
  const { tz } = opts;
  const clock = (date: Date) =>
    tz === undefined ? date : new Date(date.getTime() + (date.getTimezoneOffset() - tz) * 60_000);
  // Le graphique s'arrête à la fin de la période, jamais après maintenant.
  const end = opts.to && opts.to < now ? new Date(opts.to.getTime() - 1) : now;
  const total = emptyAmounts();
  const bySource = Object.fromEntries(
    REVENUE_SOURCES.map((source) => [source, { source, ...emptyAmounts() }]),
  ) as Record<RevenueSource, { source: RevenueSource } & Amounts>;

  const start =
    opts.from ??
    fees.reduce((min, f) => (f.createdAt < min ? f.createdAt : min), now);
  const { bucket } = opts;
  const steps =
    bucket === "hour"
      ? DAY_HOURS
      : seriesKeys(clock(start), clock(end), bucket).map((key) => ({ key, label: seriesLabel(key, bucket) }));
  const keyOf = (date: Date) =>
    bucket === "hour" ? hourKey(date, start) : seriesKey(clock(date), bucket);
  const series = new Map(
    steps.map(({ key, label }) => [
      key,
      {
        key,
        label,
        ...emptyAmounts(),
        /** Net par source, pour le graphique empilé. */
        netBySource: {} as Partial<Record<RevenueSource, number>>,
      },
    ]),
  );

  for (const fee of fees) {
    const usd = feeUsd(fee);
    const source = sourceFromKind(fee.kind);
    add(total, usd);
    add(bySource[source], usd);
    const point = series.get(keyOf(fee.createdAt));
    if (!point) continue;
    add(point, usd);
    point.netBySource[source] = (point.netBySource[source] ?? 0) + usd.net;
  }

  return { total, bySource, series: [...series.values()] };
}
