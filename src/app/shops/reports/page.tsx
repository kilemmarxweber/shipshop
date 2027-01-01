"use client";

import { mediaCoverUrl } from "@/lib/media";

import { DateFilter } from "@/components/deliveries/date-filter";
import { ExportButtons } from "@/components/reports/export-buttons";
import { useI18n } from "@/components/i18n-provider";
import { BAR_COLORS, STATUS_BAR_COLORS, StackedBars } from "@/components/reports/stacked-bars";
import { ShopPicker } from "@/components/shop-picker";
import { authClient } from "@/lib/auth-client";
import { REPORT_DAYS, isByMonth, isOneDay, reportQuery, type DayFilter } from "@/lib/day-filter";
import { fetchJson } from "@/lib/fetch-json";
import { orderStatusLabel } from "@/lib/order-status-label";
import {
    REVENUE_GROUPS,
    REVENUE_SOURCE_LABELS,
    groupAmounts,
    type RevenueSource,
} from "@/lib/platform-revenue";
import { statusWord } from "@/lib/status-words";
import { cn, formatMoney } from "@/lib/utils";
import {
    AlertTriangle,
    BarChart3,
    Package,
    TrendingUp,
    Wallet,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";

type Report = {
  role: "owner" | "vendor";
  periodLabel: string;
  shops: { id: string; name: string; slug: string }[];
  selectedShopId: string | null;
  summary: {
    soldCents: number;
    gmvCents?: number;
    aovCents?: number;
    takeRateBps?: number;
    vendorGainCents: number;
    platformFeeCents: number;
    shippingCents: number;
    refundedCents: number;
    cancelledCents: number;
    inProgressCents: number;
    soldCount: number;
    refundedCount: number;
    cancelledCount: number;
    inProgressCount: number;
    orderCount: number;
  };
  series: {
    date: string;
    label: string;
    revenueCents: number;
    orders: number;
    pendingCents: number;
    lostCents: number;
  }[];
  weekdayHeat: { day: string; revenueCents: number; orders: number }[];
  hourHeat: {
    hour: number;
    label: string;
    revenueCents: number;
    orders: number;
  }[];
  insights: {
    peakWeekday: string | null;
    peakWeekdayCents: number;
    peakHour: string | null;
    peakHourCents: number;
    sellThrough: number;
    inventoryValueCents: number;
    soldInventoryCents: number;
  };
  funnel?: {
    feed: number;
    product: number;
    purchase: number;
    feedToCardBps: number;
    cardToBuyBps: number;
  };
  wantedIntent?: { category: string; count: number; avgBudgetCents: number }[];
  shopsPro?: boolean;
  products: {
    id: string;
    title: string;
    shopName: string;
    soldQty: number;
    stockQty: number;
    soldCents: number;
    unsoldCents: number;
    image: string | null;
  }[];
  vendors: {
    shopId: string;
    shopName: string;
    ownerName: string | null;
    soldCents: number;
    gainCents: number;
    profitCents: number;
    orders: number;
    balanceCents: number;
  }[];
  attention: {
    cancelled: AttentionOrder[];
    refunded: AttentionOrder[];
    failed: AttentionOrder[];
    openIssues: {
      id: string;
      orderId: string;
      type: string;
      status: string;
      description: string;
      conversationId: string | null;
      order: {
        totalCents: number;
        product: { title: string };
        shop: { name: string };
        buyer: { name: string };
      };
    }[];
  };
};

type AttentionOrder = {
  id: string;
  status: string;
  totalCents: number;
  productCents: number;
  product: { title: string; images: string[] };
  shop: { id: string; name: string };
  buyer: { name: string };
};

function SalesChart({ series }: { series: Report["series"] }) {
  return (
    <StackedBars
      empty="Pas encore de ventes sur la période"
      format={(value) => formatMoney(value, "USD")}
      series={[
        { label: "Remises", className: STATUS_BAR_COLORS.done },
        { label: "En cours", className: STATUS_BAR_COLORS.pending },
        { label: "Annulées ou remboursées", className: STATUS_BAR_COLORS.lost },
      ]}
      data={series.map((s) => ({
        key: s.date,
        label: s.label,
        values: [s.revenueCents, s.pendingCents, s.lostCents],
        note: s.orders > 0 ? `${s.orders} cmd remise${s.orders > 1 ? "s" : ""}` : undefined,
      }))}
    />
  );
}

function BarRow({
  label,
  value,
  max,
  accent = "bg-primary",
}: {
  label: string;
  value: number;
  max: number;
  accent?: string;
}) {
  const pct = max <= 0 ? 0 : Math.round((value / max) * 100);
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-[11px]">
        <span className="font-semibold">{label}</span>
        <span className="text-muted-foreground">{formatMoney(value)}</span>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-muted/40">
        <div
          className={cn("h-full rounded-full transition-all", accent)}
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}

export default function ReportsPage() {
  const { data: session } = authClient.useSession();
  const [filter, setFilter] = useState<DayFilter>({ key: "30d" });
  const query = reportQuery(filter);
  const oneDay = isOneDay(filter);
  const [shopId, setShopId] = useState("");
  const [report, setReport] = useState<Report | null>(null);
  const [loading, setLoading] = useState(true);
  const loadedFor = useRef("");
  const [tab, setTab] = useState<"overview" | "products" | "attention">(
    "overview",
  );
  const [platform, setPlatform] = useState<{
    totals: { netUsdCents: number };
    bySource: { source: RevenueSource; shipshopNetUsdCents: number; count: number }[];
    series: { key: string; label: string; netBySource: Partial<Record<RevenueSource, number>> }[];
    fees: {
      id: string;
      kind: string;
      amountUsdCents: number;
      createdAt: string;
      shopName: string | null;
      courierName: string | null;
      note: string | null;
    }[];
  } | null>(null);

  useEffect(() => {
    if (!session) {
      setLoading(false);
      return;
    }
    const key = `${session.user.id}:${query}:${shopId}`;
    // Retour sur la page : le contenu est déjà là, on le rafraîchit sans l'effacer.
    if (loadedFor.current !== key) {
      setLoading(true);
      setPlatform(null);
    }
    // Dates changées coup sur coup : seule la dernière réponse compte.
    let alive = true;
    const q = new URLSearchParams(query);
    if (shopId) q.set("shopId", shopId);
    fetchJson<Report & { error?: string }>(`/api/reports?${q}`)
      .then(({ res, data }) => {
        if (!alive) return;
        if (!res.ok) {
          setReport(null);
          return;
        }
        setReport(data as Report);
        if ((data as Report).role === "owner") {
          fetchJson<NonNullable<typeof platform>>(
            `/api/reports/platform-fees?${query}`,
          ).then(({ res, data: fees }) => {
            if (alive && res.ok) setPlatform(fees);
          });
        } else {
          setPlatform(null);
        }
      })
      .finally(() => {
        if (!alive) return;
        loadedFor.current = key;
        setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [session, query, shopId]);

  const weekdayMax = useMemo(
    () =>
      Math.max(1, ...(report?.weekdayHeat.map((d) => d.revenueCents) ?? [1])),
    [report],
  );
  // Les 24 heures dans l'ordre (0 h → 23 h), même celles sans achat.
  const hourBusy = useMemo(() => {
    const hours = report?.hourHeat ?? [];
    const max = Math.max(1, ...hours.map((h) => h.orders));
    return Array.from({ length: 24 }, (_, hour) => {
      const h = hours.find((row) => row.hour === hour);
      const orders = h?.orders ?? 0;
      return {
        hour,
        label: `${hour}h`,
        orders,
        revenueCents: h?.revenueCents ?? 0,
        intensity: orders / max,
      };
    });
  }, [report]);
  const hasHourSales = hourBusy.some((h) => h.orders > 0);

  if (!session) {
    return (
      <div className="px-5 py-16 text-center">
        <Link href="/auth/login" className="text-primary">
          Connexion
        </Link>
      </div>
    );
  }

  const isOwner = report?.role === "owner";

  return (
    <div className="px-4 py-6 md:px-8">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-heading text-xl font-bold">
            {isOwner ? "Pilot plateforme" : "Mon rapport vendeur"}
          </h1>
          <p className="text-xs text-muted-foreground">
            {isOwner
              ? "Tous les vendeurs · CA, gains, soldes et dossiers à traiter"
              : "Vos Business · ventes, stock et pics d'achats"}
          </p>
        </div>
        <div className="flex w-full min-w-0 flex-col gap-2 sm:max-w-xs">
          <ShopPicker
            className="w-full max-w-xs"
            shops={report?.shops ?? []}
            value={shopId}
            allLabel={isOwner ? "Tous Business" : "Tous mes Business"}
            onChange={setShopId}
          />
        </div>
      </div>

      <div className="mb-4 space-y-2">
        <DateFilter
          wrap
          keys={REPORT_DAYS}
          value={filter}
          // Date effacée dans le champ : on garde le jour affiché.
          onChange={(next) => (next.key === "day" && !next.day ? undefined : setFilter(next))}
        />
        {oneDay ? (
          <p className="text-[11px] text-muted-foreground">
            Commandes passées ce jour-là, dans leur état actuel. Le stock et les soldes sont ceux de maintenant.
          </p>
        ) : null}
        {report ? (
          <ExportButtons
            report="seller"
            query={`${query}${shopId ? `&shopId=${encodeURIComponent(shopId)}` : ""}`}
          />
        ) : null}
      </div>

      {loading || !report ? (
        <p className="py-16 text-center text-sm text-muted-foreground">
          {loading ? "Chargement du rapport…" : "Aucune donnée"}
        </p>
      ) : (
        <>
          <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Kpi
              icon={<TrendingUp className="size-4 text-primary" />}
              label="CA remis"
              value={formatMoney(report.summary.soldCents)}
              hint={`${report.summary.soldCount} cmd`}
            />
            <Kpi
              icon={<BarChart3 className="size-4 text-trust" />}
              label={isOwner ? "Frais plateforme" : "Gain vendeur"}
              value={formatMoney(
                isOwner
                  ? report.summary.platformFeeCents
                  : report.summary.vendorGainCents,
              )}
              hint={
                isOwner
                  ? `Take rate ${((report.summary.takeRateBps ?? 0) / 100).toFixed(1)} %`
                  : "CA − commission et promoteurs"
              }
            />
            <Kpi
              icon={<Package className="size-4 text-amber-400" />}
              label={isOwner ? "Stock non vendu" : "Budget stock"}
              value={formatMoney(report.insights.inventoryValueCents)}
              hint={
                isOwner
                  ? `${report.insights.sellThrough}% écoulé`
                  : `${report.products.reduce((a, p) => a + p.stockQty, 0)} art. · qté × prix`
              }
            />
            <Kpi
              icon={<Wallet className="size-4 text-violet-400" />}
              label="En cours / annulations"
              value={formatMoney(
                report.summary.inProgressCents + report.summary.cancelledCents,
              )}
              hint={`${report.summary.cancelledCount} annul. · ${report.summary.refundedCount} remb.`}
            />
          </div>

          {isOwner && platform && (
            <div className="mb-4 rounded-2xl border border-border bg-surface p-4">
              <div className="flex items-center justify-between gap-2">
                <p className="text-sm font-bold">Gains Kuetu Shop (ledger)</p>
                <a
                  href={`/api/reports/platform-fees?${query}&csv=1`}
                  className="text-[11px] text-primary"
                >
                  Export CSV
                </a>
              </div>
              <p className="mt-2 text-[11px] text-muted-foreground">
                Net Kuetu Shop sur la période ({report.periodLabel})
              </p>
              <p className="text-2xl font-bold text-trust">
                {formatMoney(platform.totals.netUsdCents, "USD")}
              </p>
              <div className="mt-2">
                <ExportButtons report="platform" query={query} />
              </div>
              <div className="mt-2">
                <StackedBars
                  empty="Aucun gain sur la période"
                  format={(value) => formatMoney(value, "USD")}
                  series={REVENUE_GROUPS.map((group, i) => ({
                    label: group.label,
                    className: BAR_COLORS[i],
                  }))}
                  data={platform.series.map((point) => ({
                    key: point.key,
                    label: point.label,
                    values: groupAmounts(point.netBySource),
                  }))}
                />
              </div>
              <table className="mt-3 w-full text-xs">
                <thead className="sr-only">
                  <tr>
                    <th>Source</th>
                    <th>Opérations</th>
                    <th>Net</th>
                  </tr>
                </thead>
                <tbody>
                  {platform.bySource
                    .filter((row) => row.shipshopNetUsdCents > 0)
                    .sort((a, b) => b.shipshopNetUsdCents - a.shipshopNetUsdCents)
                    .map((row) => (
                      <tr key={row.source} className="border-t border-border/60">
                        <td className="py-1.5">
                          {REVENUE_SOURCE_LABELS[row.source] ?? row.source}
                        </td>
                        <td className="py-1.5 text-right text-muted-foreground">
                          × {row.count}
                        </td>
                        <td className="py-1.5 text-right font-bold tabular-nums">
                          {formatMoney(row.shipshopNetUsdCents, "USD")}
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
              <ul className="mt-3 max-h-40 space-y-1 overflow-auto text-[11px] text-muted-foreground">
                {platform.fees.slice(0, 20).map((f) => (
                  <li key={f.id}>
                    {statusWord("fee", f.kind)} · {formatMoney(f.amountUsdCents, "USD")} ·{" "}
                    {(f.kind === "LIVE_PASS_HELD" ? f.note : null) ??
                      f.shopName ??
                      f.courierName ??
                      new Date(f.createdAt).toLocaleDateString("fr-FR")}
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="mb-4 rounded-2xl border border-border bg-surface p-4">
            <p className="text-sm font-bold">Funnel contenu → achat</p>
            <p className="mt-1 text-[11px] text-muted-foreground">
              GMV{" "}
              {formatMoney(report.summary.gmvCents ?? report.summary.soldCents)}
              {" · "}
              panier moyen {formatMoney(report.summary.aovCents ?? 0)}
              {" · "}
              take rate {((report.summary.takeRateBps ?? 0) / 100).toFixed(1)} %
            </p>
            <div className="mt-2 grid grid-cols-3 gap-2 text-xs">
              <p>
                Vues feed
                <br />
                <span className="font-bold">{report.funnel?.feed ?? 0}</span>
              </p>
              <p>
                Fiches
                <br />
                <span className="font-bold">{report.funnel?.product ?? 0}</span>
                <span className="text-muted-foreground">
                  {" "}
                  ({((report.funnel?.feedToCardBps ?? 0) / 100).toFixed(1)} %)
                </span>
              </p>
              <p>
                Achats
                <br />
                <span className="font-bold">
                  {report.funnel?.purchase ?? 0}
                </span>
                <span className="text-muted-foreground">
                  {" "}
                  ({((report.funnel?.cardToBuyBps ?? 0) / 100).toFixed(1)} %)
                </span>
              </p>
            </div>
            {(report.wantedIntent?.length ?? 0) > 0 ? (
              <ul className="mt-3 space-y-1 text-[11px] text-muted-foreground">
                {report.wantedIntent!.slice(0, 6).map((row) => (
                  <li key={row.category}>
                    Besoin {row.category} · {row.count} · budget moy.{" "}
                    {formatMoney(row.avgBudgetCents)}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-2 text-[11px] text-muted-foreground">
                ShopNeeds reste gratuit — l&apos;intention d&apos;achat alimente
                le reco.
              </p>
            )}
            {report.shopsPro ? (
              <p className="mt-2 text-[11px] text-trust">
                ShopPro actif — outils étendus.
              </p>
            ) : (
              <p className="mt-2 text-[11px] text-muted-foreground">
                ShopPro est optionnel (productivité, pas l&apos;accès au
                marché).
              </p>
            )}
          </div>

          {(oneDay
            ? report.insights.peakHourCents > 0
            : report.insights.peakWeekday || report.insights.peakHour) && (
            <div className="mb-4 rounded-2xl border border-primary/25 bg-primary/10 px-4 py-3 text-xs">
              <p className="font-bold text-primary">
                Pics d&apos;achats en ligne
              </p>
              <p className="mt-1 text-muted-foreground">
                {oneDay ? null : (
                  <>
                    Meilleur jour :{" "}
                    <span className="font-semibold text-white">
                      {report.insights.peakWeekday ?? "—"}
                    </span>{" "}
                    ({formatMoney(report.insights.peakWeekdayCents)}) ·{" "}
                  </>
                )}
                Heure forte :{" "}
                <span className="font-semibold text-white">
                  {report.insights.peakHour ?? "—"}
                </span>{" "}
                ({formatMoney(report.insights.peakHourCents)})
              </p>
            </div>
          )}

          <div className="mb-4 flex gap-1 rounded-xl border border-border bg-surface p-1">
            {(
              [
                ["overview", "Vue"],
                ["products", "Produits"],
                ["attention", "À traiter"],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setTab(key)}
                className={cn(
                  "relative flex-1 rounded-lg py-2 text-xs font-semibold",
                  tab === key
                    ? "bg-white/10 text-white"
                    : "text-muted-foreground",
                )}
              >
                {label}
                {key === "attention" &&
                  report.attention.cancelled.length +
                    report.attention.refunded.length +
                    report.attention.openIssues.length >
                    0 && (
                    <span className="absolute top-1 right-2 size-1.5 rounded-full bg-amber-400" />
                  )}
              </button>
            ))}
          </div>

          {tab === "overview" && (
            <div className="space-y-4">
              <section className="rounded-2xl border border-border bg-surface p-4">
                <p className="mb-1 text-xs font-bold">Situation des ventes</p>
                <p className="mb-2 text-[10px] text-muted-foreground">
                  {report.periodLabel} · {oneDay ? "par heure" : isByMonth(filter) ? "par mois" : "par jour"} · en dollars
                </p>
                <SalesChart series={report.series} />
              </section>

              {/* Un seul jour : le graphique ci-dessus est déjà heure par heure. */}
              {oneDay ? null : (
                <>
                  <section className="rounded-2xl border border-border bg-surface p-4">
                    <p className="mb-3 text-xs font-bold">Par jour de la semaine</p>
                    <div className="space-y-2.5">
                      {report.weekdayHeat.map((d) => (
                        <BarRow
                          key={d.day}
                          label={`${d.day} · ${d.orders} cmd`}
                          value={d.revenueCents}
                          max={weekdayMax}
                        />
                      ))}
                    </div>
                  </section>

                  <section className="rounded-2xl border border-border bg-surface p-4">
                    <p className="text-xs font-bold">Heures d&apos;achat</p>
                    <p className="mb-3 text-[11px] text-muted-foreground">
                      {hasHourSales
                        ? "Ventes terminées par heure, de 0 h à 23 h (heure de ton appareil). Plus c’est foncé, plus il y a d’achats."
                        : "Aucune vente terminée sur cette période."}
                    </p>
                    {/* 2 lignes de 12 : 0 h → 11 h, puis 12 h → 23 h */}
                    <div className="grid grid-cols-12 gap-1">
                      {hourBusy.map((h) => (
                        <div
                          key={h.hour}
                          title={`${h.label} · ${h.orders} cmd · ${formatMoney(h.revenueCents)}`}
                          className="flex min-w-0 flex-col items-center gap-1"
                        >
                          <div className="relative h-8 w-full overflow-hidden rounded-md bg-muted">
                            {h.orders > 0 ? (
                              <div
                                className="absolute inset-0 bg-primary"
                                style={{ opacity: 0.2 + h.intensity * 0.8 }}
                              />
                            ) : null}
                            {h.orders > 0 ? (
                              <span
                                className={`relative flex h-full items-center justify-center text-[10px] font-bold ${
                                  h.intensity > 0.5 ? "text-primary-foreground" : "text-foreground"
                                }`}
                              >
                                {h.orders}
                              </span>
                            ) : null}
                          </div>
                          <span className="w-full text-center text-[10px] tabular-nums text-muted-foreground">
                            {h.label}
                          </span>
                        </div>
                      ))}
                    </div>
                  </section>
                </>
              )}

              {report.vendors.length > 0 && (
                <section className="rounded-2xl border border-border bg-surface p-4">
                  <p className="mb-3 text-xs font-bold">
                    {isOwner
                      ? "Vendeurs — gain, bénéfice & solde"
                      : "Mes Business"}
                  </p>
                  <ul className="space-y-2">
                    {report.vendors.map((v) => (
                      <li
                        key={v.shopId}
                        className="flex items-center gap-3 rounded-xl border border-border bg-background/60 px-3 py-2.5"
                      >
                        <button
                          type="button"
                          className="min-w-0 flex-1 cursor-pointer text-left"
                          onClick={() => setShopId(v.shopId)}
                        >
                          <p className="truncate text-sm font-semibold">
                            {v.shopName}
                          </p>
                          <p className="text-[10px] text-muted-foreground">
                            {v.ownerName ? `${v.ownerName} · ` : ""}
                            {v.orders} ventes · Gain {formatMoney(v.gainCents)}
                          </p>
                        </button>
                        <div className="text-right">
                          <p className="text-xs font-bold text-trust">
                            {formatMoney(v.balanceCents)}
                          </p>
                          <p className="text-[9px] text-muted-foreground">
                            solde
                          </p>
                        </div>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
            </div>
          )}

          {tab === "products" && (
            <section className="space-y-2">
              <p className="text-[11px] text-muted-foreground">
                {isOwner
                  ? "Top produits plateforme — vendu vs stock (qté × prix)"
                  : "Vos produits uniquement — vendu vs budget stock (qté × prix)"}
              </p>
              {report.products.length === 0 ? (
                <p className="py-10 text-center text-sm text-muted-foreground">
                  Aucun produit
                </p>
              ) : (
                report.products.map((p) => {
                  const total = Math.max(1, p.soldCents + p.unsoldCents);
                  const soldPct = Math.round((p.soldCents / total) * 100);
                  return (
                    <div
                      key={p.id}
                      className="rounded-2xl border border-border bg-surface p-3"
                    >
                      <div className="flex gap-3">
                        <div
                          className="size-11 shrink-0 rounded-xl bg-cover bg-center bg-muted/40"
                          style={
                            p.image
                              ? { backgroundImage: `url(${p.image})` }
                              : undefined
                          }
                        />
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-semibold">
                            {p.title}
                          </p>
                          <p className="text-[10px] text-muted-foreground">
                            {p.shopName} · {p.soldQty} vendus · {p.stockQty} en
                            stock
                          </p>
                          <div className="mt-2 flex h-2 overflow-hidden rounded-full bg-muted/40">
                            <div
                              className="bg-trust"
                              style={{ width: `${soldPct}%` }}
                            />
                            <div
                              className="bg-amber-500/70"
                              style={{ width: `${100 - soldPct}%` }}
                            />
                          </div>
                          <div className="mt-1 flex justify-between text-[10px]">
                            <span className="text-trust">
                              Vendu {formatMoney(p.soldCents)}
                            </span>
                            <span className="text-amber-400">
                              Non vendu {formatMoney(p.unsoldCents)}
                            </span>
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </section>
          )}

          {tab === "attention" && (
            <div className="space-y-4">
              <AttentionBlock
                title="Signalements urgents ouverts"
                empty="Aucun signalement ouvert"
                icon
                count={report.attention.openIssues.length}
              >
                {report.attention.openIssues.map((i) => (
                  <li
                    key={i.id}
                    className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2.5"
                  >
                    <p className="text-xs font-bold text-amber-400">
                      {statusWord("issue", i.type)} · {i.order.shop.name}
                    </p>
                    <p className="truncate text-[11px] text-muted-foreground">
                      {i.order.product.title} — {i.order.buyer.name}
                    </p>
                    <div className="mt-2 flex flex-wrap gap-2">
                      <Link
                        href={`/orders/${i.orderId}`}
                        className="text-[11px] font-semibold text-primary"
                      >
                        Commande →
                      </Link>
                      {i.conversationId && (
                        <Link
                          href={`/messages/${i.conversationId}`}
                          className="text-[11px] font-semibold text-amber-400"
                        >
                          Messages →
                        </Link>
                      )}
                    </div>
                  </li>
                ))}
              </AttentionBlock>

              <AttentionBlock
                title="Annulations (toujours visibles)"
                empty="Aucune annulation sur la période"
                count={report.attention.cancelled.length}
              >
                {report.attention.cancelled.map((o) => (
                  <AttentionOrderRow key={o.id} order={o} />
                ))}
              </AttentionBlock>

              <AttentionBlock
                title="Remboursements"
                empty="Aucun remboursement sur la période"
                count={report.attention.refunded.length}
              >
                {report.attention.refunded.map((o) => (
                  <AttentionOrderRow key={o.id} order={o} />
                ))}
              </AttentionBlock>

              <AttentionBlock
                title="Livraisons échouées"
                empty="Aucun échec"
                count={report.attention.failed.length}
              >
                {report.attention.failed.map((o) => (
                  <AttentionOrderRow key={o.id} order={o} />
                ))}
              </AttentionBlock>
            </div>
          )}
        </>
      )}
    </div>
  );
}

function Kpi({
  icon,
  label,
  value,
  hint,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  hint: string;
}) {
  return (
    <div className="rounded-2xl border border-border bg-surface p-3">
      {icon}
      <p className="mt-1 font-heading text-base font-extrabold leading-tight">
        {value}
      </p>
      <p className="text-[10px] font-semibold tracking-wide text-muted-foreground uppercase">
        {label}
      </p>
      <p className="text-[10px] text-muted-foreground">{hint}</p>
    </div>
  );
}

function AttentionBlock({
  title,
  empty,
  children,
  icon,
  count,
}: {
  title: string;
  empty: string;
  children: React.ReactNode;
  icon?: boolean;
  count: number;
}) {
  return (
    <section className="rounded-2xl border border-border bg-surface p-4">
      <p className="mb-3 flex items-center gap-1.5 text-xs font-bold">
        {icon && <AlertTriangle className="size-3.5 text-amber-400" />}
        {title}
        {count > 0 && (
          <span className="rounded bg-white/10 px-1.5 py-0.5 text-[9px]">
            {count}
          </span>
        )}
      </p>
      {count === 0 ? (
        <p className="text-[11px] text-muted-foreground">{empty}</p>
      ) : (
        <ul className="space-y-2">{children}</ul>
      )}
    </section>
  );
}

function AttentionOrderRow({ order }: { order: AttentionOrder }) {
  const { t } = useI18n();
  return (
    <li className="flex items-center gap-3 rounded-xl border border-border px-3 py-2">
      <div
        className="size-9 shrink-0 rounded-lg bg-cover bg-center bg-muted/40"
        style={
          mediaCoverUrl(order.product.images)
            ? { backgroundImage: `url(${mediaCoverUrl(order.product.images)})` }
            : undefined
        }
      />
      <div className="min-w-0 flex-1">
        <p className="truncate text-xs font-semibold">{order.product.title}</p>
        <p className="text-[10px] text-muted-foreground">
          {order.shop.name} · {order.buyer.name} ·{" "}
          {orderStatusLabel(t, order.status)}
        </p>
      </div>
      <div className="text-right">
        <p className="text-[11px] font-bold">
          {formatMoney(order.totalCents || order.productCents)}
        </p>
        <Link
          href={`/orders/${order.id}`}
          className="text-[10px] font-semibold text-primary"
        >
          Voir →
        </Link>
      </div>
    </li>
  );
}
