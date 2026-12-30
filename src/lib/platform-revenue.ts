/**
 * Gains Kwetu Shop : regroupement des lignes `platform_fee` par source et par
 * date. La période choisit ce qu'on compte ; le pas (jour, mois, année) ne fait
 * que regrouper, il ne raccourcit jamais la période.
 */
import type { ReportPeriod } from "@/lib/reports";

export type RevenueBucket = "day" | "month" | "year";

/** Familles du graphique : sept au plus, pour rester lisible. */
export const REVENUE_GROUPS: { label: string; sources: string[] }[] = [
  { label: "Commissions sur ventes", sources: ["sale"] },
  { label: "Livraisons", sources: ["shipping"] },
  { label: "Recharges et retraits", sources: ["deposit", "withdrawal", "transferExternal", "transferInternal"] },
  { label: "ShopBoost et ShopPro", sources: ["boost", "pro"] },
  { label: "Publicité", sources: ["ads"] },
  { label: "Cadeaux et billets", sources: ["gift", "ticket"] },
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
};

export const REVENUE_KINDS = [...Object.keys(SOURCE_BY_KIND), "LOSS_PENALTY"];

export function sourceFromKind(kind: string): RevenueSource {
  return SOURCE_BY_KIND[kind] ?? "other";
}

export function parseBucket(raw: string | null, period: ReportPeriod): RevenueBucket {
  if (raw === "day" || raw === "month" || raw === "year") return raw;
  return period === "all" ? "month" : "day";
}

const MONTHS = ["Jan", "Fév", "Mar", "Avr", "Mai", "Jun", "Jul", "Aoû", "Sep", "Oct", "Nov", "Déc"];

export function seriesKey(date: Date, bucket: RevenueBucket) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  if (bucket === "day") return `${y}-${m}-${String(date.getDate()).padStart(2, "0")}`;
  if (bucket === "month") return `${y}-${m}`;
  return String(y);
}

export function seriesLabel(key: string, bucket: RevenueBucket) {
  if (bucket === "year") return key;
  const [y, m, d] = key.split("-");
  const month = MONTHS[Number(m) - 1] ?? m;
  return bucket === "month" ? `${month} ${y}` : `${Number(d)} ${month}`;
}

/** Toutes les dates entre le début et aujourd'hui, pour que les trous restent visibles. */
export function seriesKeys(from: Date, to: Date, bucket: RevenueBucket) {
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
  opts: { bucket: RevenueBucket; from: Date | null; now?: Date },
) {
  const now = opts.now ?? new Date();
  const total = emptyAmounts();
  const bySource = Object.fromEntries(
    REVENUE_SOURCES.map((source) => [source, { source, ...emptyAmounts() }]),
  ) as Record<RevenueSource, { source: RevenueSource } & Amounts>;

  const start =
    opts.from ??
    fees.reduce((min, f) => (f.createdAt < min ? f.createdAt : min), now);
  const series = new Map(
    seriesKeys(start, now, opts.bucket).map((key) => [
      key,
      {
        key,
        label: seriesLabel(key, opts.bucket),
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
    const point = series.get(seriesKey(fee.createdAt, opts.bucket));
    if (!point) continue;
    add(point, usd);
    point.netBySource[source] = (point.netBySource[source] ?? 0) + usd.net;
  }

  return { total, bySource, series: [...series.values()] };
}
