"use client";

/**
 * Rapport de la demande (propriétaire de la plateforme), même contenu que
 * l'écran de l'app : ce que les clients aiment, commandent et achètent, et
 * les objectifs des boosts, pubs et challenges.
 */
import Link from "next/link";
import { Lightbulb } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { DateFilter } from "@/components/deliveries/date-filter";
import { PageLoader } from "@/components/page-loader";
import { ExportButtons } from "@/components/reports/export-buttons";
import { REPORT_DAYS, isOneDay, reportQuery, type DayFilter } from "@/lib/day-filter";
import type { DemandReport } from "@/lib/demand-report/load";
import { cn, formatMoney } from "@/lib/utils";

type Report = DemandReport & { periodLabel: string };
type ProductRow = Report["products"][number];
type Tab = "products" | "boosts" | "campaigns" | "challenges";
type Sort = "likes" | "ordered" | "bought" | "shipdeal";
type Tone = "good" | "info" | "bad" | "warn" | "neutral";

const TABS: [Tab, string][] = [["products", "Produits"], ["boosts", "Boosts"], ["campaigns", "Pubs"], ["challenges", "Challenges"]];
const SORTS: [Sort, string, (p: ProductRow) => number][] = [
  ["likes", "Plus aimés", (p) => p.likes],
  ["ordered", "Plus commandés", (p) => p.ordered],
  ["bought", "Plus achetés", (p) => p.bought],
  ["shipdeal", "ShopDeal", (p) => p.deal.units],
];
const OUTCOME: Record<string, [string, Tone]> = {
  reached: ["Objectif atteint", "good"],
  running: ["En cours", "info"],
  missed: ["Non atteint", "bad"],
  suspended: ["Suspendu", "warn"],
};
const STATE: Record<string, [string, Tone]> = {
  upcoming: ["À venir", "neutral"],
  running: ["En cours", "info"],
  ended: ["Terminé", "neutral"],
};
const OBJECTIVE: Record<string, [string, string]> = {
  DISCOVERY: ["découverte", "impressions"],
  ENGAGEMENT: ["engagement", "clics"],
  CONVERSION: ["conversion", "conversions"],
};
const TONE: Record<Tone, string> = {
  good: "bg-trust/20",
  info: "bg-blue-500/20",
  bad: "bg-destructive/20",
  warn: "bg-amber-500/25",
  neutral: "bg-muted",
};

const count = (n: number) => new Intl.NumberFormat("fr-FR").format(n);
const day = (value: string | Date) =>
  new Date(value).toLocaleDateString("fr-FR", { day: "numeric", month: "short" });

export default function DemandReportPage() {
  const [filter, setFilter] = useState<DayFilter>({ key: "30d" });
  const query = reportQuery(filter);
  const [tab, setTab] = useState<Tab>("products");
  const [sort, setSort] = useState<Sort>("ordered");
  const [shown, setShown] = useState(10);
  const [result, setResult] = useState<{ query: string; report: Report | null; error: string | null } | null>(null);

  useEffect(() => {
    let alive = true;
    fetch(`/api/admin/demand-report?${query}`, { cache: "no-store" })
      .then(async (res) => {
        const body = await res.json().catch(() => ({}));
        if (!alive) return;
        setResult({
          query,
          report: res.ok ? (body as Report) : null,
          error: res.ok ? null : (body.error ?? "Rapport indisponible."),
        });
      })
      .catch(() => alive && setResult({ query, report: null, error: "Serveur indisponible." }));
    return () => {
      alive = false;
    };
  }, [query]);

  const current = result?.query === query ? result : null;
  const report = current?.report;
  const value = SORTS.find((s) => s[0] === sort)![2];
  const products = (report?.products ?? [])
    .filter((p) => value(p) > 0)
    .sort((a, b) => value(b) - value(a) || b.ordered - a.ordered);
  const list =
    tab === "products" ? products : report ? report.objectives[tab].rows : [];

  return (
    <main className="mx-auto w-full max-w-2xl space-y-3 px-4 pb-24 pt-4">
      <div>
        <h1 className="font-heading text-2xl font-extrabold">Rapport de la demande</h1>
        <p className="mt-1 text-xs text-muted-foreground">
          Ce que les clients aiment, commandent et achètent, et les objectifs des boosts, pubs et challenges.
        </p>
      </div>
      <DateFilter
        wrap
        keys={REPORT_DAYS}
        value={filter}
        onChange={(next) => {
          // Date effacée dans le champ : on garde le jour affiché.
          if (next.key === "day" && !next.day) return;
          setFilter(next);
          setShown(10);
        }}
      />
      {report ? <ExportButtons report="demand" query={query} /> : null}
      <Chips items={TABS} value={tab} onChange={(v) => { setTab(v); setShown(10); }} />

      {!current ? <PageLoader /> : null}
      {current?.error ? <p role="alert" className="py-8 text-center text-sm text-muted-foreground">{current.error}</p> : null}

      {report && tab === "products" ? (
        <>
          <Grid>
            <Kpi label="J’aime" value={count(report.summary.likes)} />
            <Kpi label="Commandés · prix normal" value={count(report.summary.normalUnits)} hint={`${count(report.summary.normalOrders)} commandes`} />
            <Kpi
              label="Commandés · ShopDeal"
              value={count(report.summary.dealUnits)}
              hint={`${report.summary.dealSharePct} % des unités${report.summary.dealDiscountPct != null ? ` · remise moy. ${report.summary.dealDiscountPct} %` : ""}`}
            />
            <Kpi
              label="Achetés (reçus)"
              value={count(report.summary.normalBoughtUnits + report.summary.dealBoughtUnits)}
              hint={`normal ${count(report.summary.normalBoughtUnits)} · ShopDeal ${count(report.summary.dealBoughtUnits)}`}
            />
          </Grid>
          {report.summary.money.length > 0 ? (
            <Card title="Montants des articles">
              {report.summary.money.map((m) => (
                <Line key={m.currency} label={`Prix normal ${formatMoney(m.normalCents, m.currency)}`} value={`ShopDeal ${formatMoney(m.dealCents, m.currency)}`} />
              ))}
            </Card>
          ) : null}
          {report.summary.likedNotOrdered > 0 ? (
            <p className="flex gap-2 rounded-xl bg-amber-500/20 p-3 text-xs">
              <Lightbulb className="size-4 shrink-0" aria-hidden />
              {count(report.summary.likedNotOrdered)} produit(s) aimé(s) sur la période sans aucune commande :
              demande à creuser (prix, stock, ShopDeal).
            </p>
          ) : null}
          {report.categories.length > 0 ? (
            <Card title="Besoins par catégorie">
              {report.categories.map((c) => (
                <Line key={c.category} label={c.category} value={`${count(c.ordered)} commandés · ${count(c.likes)} ♥`} />
              ))}
            </Card>
          ) : null}
          <Chips items={SORTS.map(([k, l]) => [k, l] as [Sort, string])} value={sort} onChange={(v) => { setSort(v); setShown(10); }} />
          {products.length === 0 ? <Empty>Aucun produit {isOneDay(filter) ? "le" : "sur"} {report.periodLabel.toLowerCase()} pour ce classement.</Empty> : null}
          {products.slice(0, shown).map((p, i) => (
            <Card key={p.id}>
              <div className="flex items-center gap-3">
                <span className="w-5 text-center text-sm font-extrabold text-muted-foreground">{i + 1}</span>
                {p.image ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={p.image} alt="" className="size-12 rounded-lg object-cover" />
                ) : (
                  <span className="size-12 rounded-lg bg-muted" />
                )}
                <Link href={`/product/${p.id}`} className="min-w-0 flex-1">
                  <p className="line-clamp-2 text-sm font-bold">{p.title}</p>
                  <p className="truncate text-[11px] text-muted-foreground">
                    {p.shopName} · {p.category} · catalogue {formatMoney(p.priceCents, p.currency)}
                  </p>
                </Link>
              </div>
              <p className="text-xs">
                <b>{count(p.likes)}</b> j’aime · <b>{count(p.ordered)}</b> commandés · <b>{count(p.bought)}</b> reçus
              </p>
              {p.normal.units > 0 ? (
                <Line label={`Prix normal · ${count(p.normal.units)} u.`} value={p.normal.unitCents != null ? `${formatMoney(p.normal.unitCents, p.currency)} / u.` : "—"} />
              ) : null}
              {p.deal.units > 0 ? (
                <Line
                  label={`ShopDeal · ${count(p.deal.units)} u.${p.deal.discountPct != null ? ` · −${p.deal.discountPct} %` : ""}`}
                  value={p.deal.unitCents != null ? `${formatMoney(p.deal.unitCents, p.currency)} / u.` : "—"}
                />
              ) : null}
              {p.likes > 0 && p.ordered === 0 ? <Badge label="Aimé, jamais commandé" tone="warn" /> : null}
            </Card>
          ))}
        </>
      ) : null}

      {report && tab === "boosts" ? (
        <>
          <Grid>
            <Kpi label="Objectif atteint" value={count(report.objectives.boosts.summary.reached)} />
            <Kpi label="En cours" value={count(report.objectives.boosts.summary.running)} />
            <Kpi label="Non atteints" value={count(report.objectives.boosts.summary.missed)} />
            <Kpi label="Suspendus" value={count(report.objectives.boosts.summary.suspended)} />
          </Grid>
          <Note>Objectif = impressions visibles prévues pour la campagne (estimation, jamais garantie).</Note>
          {list.length === 0 ? <Empty>Aucun boost sur la période.</Empty> : null}
          {report.objectives.boosts.rows.slice(0, shown).map((b) => (
            <Card key={b.id}>
              <Head title={b.productTitle} sub={`${b.shopName} · ${day(b.startsAt)} → ${day(b.endsAt)}${b.source === "SHIPREWARDS" ? " · offert" : ""}`}>
                <Badge label={OUTCOME[b.outcome][0]} tone={OUTCOME[b.outcome][1]} />
              </Head>
              <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                <div className="h-full rounded-full bg-primary" style={{ width: `${Math.max(2, Math.min(100, b.progressPct))}%` }} />
              </div>
              <Line label={`${count(b.impressions)} / ${count(b.goalImpressions)} impressions`} value={`${b.progressPct} %`} />
              <Note>
                {count(b.reach)} personnes · {count(b.clicks)} clics · {count(b.orders)} commandes ·{" "}
                {formatMoney(b.revenueCents, b.currency)} de ventes · budget {formatMoney(b.budgetCents, b.currency)}
              </Note>
            </Card>
          ))}
        </>
      ) : null}

      {report && tab === "campaigns" ? (
        <>
          <Grid>
            <Kpi label="Campagnes" value={count(report.objectives.campaigns.summary.total)} hint={`${count(report.objectives.campaigns.summary.running)} en cours`} />
            <Kpi label="Impressions" value={count(report.objectives.campaigns.summary.impressions)} />
            <Kpi label="Clics" value={count(report.objectives.campaigns.summary.clicks)} />
            <Kpi label="Conversions" value={count(report.objectives.campaigns.summary.conversions)} />
          </Grid>
          <Note>Les pubs n’ont pas d’objectif chiffré à la création : chaque campagne montre le résultat de la mesure liée à son objectif.</Note>
          {list.length === 0 ? <Empty>Aucune pub sur la période.</Empty> : null}
          {report.objectives.campaigns.rows.slice(0, shown).map((r) => (
            <Card key={r.id}>
              <Head title={r.title} sub={`Objectif ${OBJECTIVE[r.objective][0]} · budget ${formatMoney(r.budgetCents, r.currency)}`}>
                <Badge label={STATE[r.state][0]} tone={STATE[r.state][1]} />
              </Head>
              <Line label={`Résultat : ${count(r.main)} ${OBJECTIVE[r.objective][1]}`} value={`CTR ${r.ctrPct} %`} />
              <Note>
                {count(r.impressions)} impressions · {count(r.clicks)} clics · {count(r.conversions)} conversions ({r.conversionPct} % des clics)
              </Note>
            </Card>
          ))}
        </>
      ) : null}

      {report && tab === "challenges" ? (
        <>
          <Grid>
            <Kpi label="Challenges" value={count(report.objectives.challenges.summary.total)} />
            <Kpi label="En cours" value={count(report.objectives.challenges.summary.running)} />
            <Kpi label="Terminés" value={count(report.objectives.challenges.summary.ended)} />
            <Kpi label="Challengeurs" value={count(report.objectives.challenges.summary.participants)} hint="sur la période" />
          </Grid>
          <Note>Les challenges n’ont pas d’objectif chiffré : le résultat est le nombre de challengeurs.</Note>
          {list.length === 0 ? <Empty>Aucun challenge sur la période.</Empty> : null}
          {report.objectives.challenges.rows.slice(0, shown).map((r) => (
            <Card key={r.id}>
              <Head title={r.title} sub={[`${day(r.startsAt)} → ${day(r.endsAt)}`, r.city, r.sponsorTitle].filter(Boolean).join(" · ")}>
                <Badge label={STATE[r.state][0]} tone={STATE[r.state][1]} />
              </Head>
              <Line label={`${count(r.participants)} challengeurs sur la période`} value={`${count(r.totalParticipants)} au total`} />
              {r.productTitle ? <Note>Produit : {r.productTitle}</Note> : null}
            </Card>
          ))}
        </>
      ) : null}

      {report && list.length > shown ? (
        <button type="button" onClick={() => setShown((n) => n + 10)} className="min-h-11 w-full rounded-xl border border-border text-sm font-bold text-primary">
          Voir plus ({count(list.length - shown)})
        </button>
      ) : null}
      {report && tab !== "products" && report.objectives[tab].truncated ? <Note>Liste limitée aux 300 plus récents.</Note> : null}
    </main>
  );
}

function Chips<K extends string>({ items, value, onChange }: { items: [K, string][]; value: K; onChange: (key: K) => void }) {
  return (
    <div role="tablist" className="flex gap-2 overflow-x-auto pb-1">
      {items.map(([key, label]) => (
        <button
          key={key}
          type="button"
          role="tab"
          aria-selected={key === value}
          onClick={() => onChange(key)}
          className={cn(
            "min-h-11 shrink-0 rounded-xl border border-border px-4 text-[13px] font-bold",
            key === value ? "bg-primary text-primary-foreground" : "bg-card",
          )}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

function Grid({ children }: { children: ReactNode }) {
  return <div className="grid grid-cols-2 gap-2">{children}</div>;
}

function Kpi({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-2xl border border-border bg-card p-3">
      <p className="text-[11px] font-semibold text-muted-foreground">{label}</p>
      <p className="text-xl font-extrabold">{value}</p>
      {hint ? <p className="text-[10px] text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

function Card({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <section className="space-y-2 rounded-2xl border border-border bg-card p-3.5">
      {title ? <h2 className="text-[15px] font-extrabold">{title}</h2> : null}
      {children}
    </section>
  );
}

function Head({ title, sub, children }: { title: string; sub: string; children: ReactNode }) {
  return (
    <div className="flex items-start gap-2">
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-bold">{title}</p>
        <p className="truncate text-[11px] text-muted-foreground">{sub}</p>
      </div>
      {children}
    </div>
  );
}

function Line({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center gap-2 text-[13px]">
      <span className="flex-1">{label}</span>
      <b>{value}</b>
    </div>
  );
}

function Badge({ label, tone }: { label: string; tone: Tone }) {
  return <span className={cn("inline-block shrink-0 rounded-full px-2 py-0.5 text-[11px] font-bold", TONE[tone])}>{label}</span>;
}

function Note({ children }: { children: ReactNode }) {
  return <p className="text-[11px] text-muted-foreground">{children}</p>;
}

function Empty({ children }: { children: ReactNode }) {
  return <p className="py-6 text-center text-sm text-muted-foreground">{children}</p>;
}
