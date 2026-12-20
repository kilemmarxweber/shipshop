"use client";

import { usePageBack } from "@/components/back-nav-context";
import { FeedLoadSentinel } from "@/components/feed-load-trigger";
import { PageLoader } from "@/components/page-loader";
import { usePaginatedList } from "@/lib/use-paginated-list";
import { useRequireSession } from "@/lib/use-require-session";
import { cn, formatMoney } from "@/lib/utils";
import { ChevronRight, Loader2, Rocket } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

type Bucket = "active" | "ended" | "suspended";

type Campaign = {
  id: string;
  zone: string;
  status: string;
  statusReason: string | null;
  startsAt: string;
  endsAt: string;
  endedAt: string | null;
  currency: string;
  budgetCents: number;
  budgetRemainingCents: number;
  goal: number;
  measured: {
    impressions: number;
    reach: number;
    clicks: number;
    likes: number;
    orders: number;
    progressPct: number;
  };
  estimate: { projectedImpressions: number; projectedPct: number };
  product?: { id: string; title: string; image: string | null };
};

type Totals = Record<Bucket, number> & {
  impressions: number;
  reach: number;
  likes: number;
  orders: number;
  revenueCents: number;
  budgetCents: number;
};

const TABS: [Bucket, string, string][] = [
  [
    "active",
    "Actives",
    "Aucune campagne en cours. Booste un article depuis sa page, avec « ShipBoost ».",
  ],
  ["ended", "Terminées", "Aucune campagne terminée pour l’instant."],
  ["suspended", "Suspendues", "Aucune campagne suspendue."],
];

const count = (value: number) => Math.round(value || 0).toLocaleString("fr-FR");
const day = (iso: string) =>
  new Date(iso).toLocaleDateString("fr-FR", { day: "numeric", month: "short" });

function statusText({ status, statusReason }: Campaign) {
  if (status === "ACTIVE") return "En cours";
  if (status === "PAUSED") return "En pause";
  if (status === "SUSPENDED") {
    return statusReason === "product_unavailable"
      ? "Suspendue · article indisponible"
      : "Suspendue";
  }
  return statusReason === "goal_reached" ? "Terminée · objectif atteint" : "Terminée";
}

/** Couleur du statut : point, texte et barre. */
function statusTone(status: string) {
  if (status === "ACTIVE") return { text: "text-trust", bar: "bg-trust" };
  if (status === "COMPLETED") return { text: "text-muted-foreground", bar: "bg-muted-foreground" };
  return { text: "text-amber-600 dark:text-amber-400", bar: "bg-amber-500" };
}

function Stats({ items, className }: { items: [string, number][]; className?: string }) {
  return (
    <dl className={cn("grid grid-cols-4 gap-1.5 text-center", className)}>
      {items.map(([label, value]) => (
        <div key={label} className="flex min-w-0 flex-col-reverse">
          <dt className="truncate text-[11px] text-muted-foreground">{label}</dt>
          <dd className="truncate text-base font-extrabold tabular-nums">{count(value)}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Progression d'une campagne : mesuré, estimé (jamais garanti), budget. */
function CampaignCard({ campaign }: { campaign: Campaign }) {
  const { measured: m, estimate } = campaign;
  const pct = Math.min(100, Math.max(0, m.progressPct));
  const projected = Math.min(100, Math.max(pct, estimate.projectedPct));
  const tone = statusTone(campaign.status);
  const ended = campaign.status === "COMPLETED";
  return (
    <Link
      href={`/seller/boost/${campaign.id}`}
      className="flex flex-col gap-2 rounded-2xl border border-[rgba(127,127,140,0.22)] bg-card p-3.5 no-underline transition-colors outline-none hover:border-primary/50 focus-visible:ring-3 focus-visible:ring-ring/50"
    >
      <span className="flex items-center gap-2.5">
        <span className="grid size-11 shrink-0 place-items-center overflow-hidden rounded-[10px] bg-muted text-muted-foreground">
          {campaign.product?.image ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={campaign.product.image} alt="" className="size-full object-cover" />
          ) : (
            <Rocket aria-hidden className="size-[18px]" />
          )}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-extrabold">
            {campaign.product?.title ?? "Article"}
          </span>
          <span className="block truncate text-xs text-muted-foreground">{campaign.zone}</span>
        </span>
        <ChevronRight aria-hidden className="size-[18px] shrink-0 text-muted-foreground" />
      </span>

      <span className="flex items-center gap-1.5 text-xs">
        <span aria-hidden className={cn("size-2 shrink-0 rounded-full", tone.bar)} />
        <span className={cn("min-w-0 flex-1 font-bold", tone.text)}>{statusText(campaign)}</span>
        <span className="shrink-0 text-[11px] text-muted-foreground">
          {day(campaign.startsAt)} → {day(campaign.endedAt ?? campaign.endsAt)}
        </span>
      </span>

      <span className="flex items-end justify-between gap-2">
        <span className="min-w-0 text-[15px] font-extrabold">
          {count(m.impressions)} / {count(campaign.goal)} impressions
        </span>
        <span className="shrink-0 text-lg leading-6 font-black tabular-nums">{Math.round(pct)} %</span>
      </span>
      <span aria-hidden className="relative block h-2 overflow-hidden rounded bg-muted">
        {!ended && projected > pct ? (
          <span
            className={cn("absolute inset-y-0 left-0 rounded opacity-25", tone.bar)}
            style={{ width: `${projected}%` }}
          />
        ) : null}
        <span
          className={cn("absolute inset-y-0 left-0 rounded", tone.bar)}
          style={{ width: `${pct}%` }}
        />
      </span>
      {ended ? null : (
        <span className="text-[11px] leading-[15px] text-muted-foreground">
          Estimation d’ici la fin : ~{count(estimate.projectedImpressions)} impressions (
          {Math.round(estimate.projectedPct)} %), selon le rythme actuel, non garantie.
        </span>
      )}
      <Stats
        items={[
          ["Touchés", m.reach],
          ["Clics", m.clicks],
          ["J’aime", m.likes],
          ["Commandes", m.orders],
        ]}
      />
      <span className="text-[11px] text-muted-foreground">
        {ended
          ? `Budget : ${formatMoney(campaign.budgetCents, campaign.currency)}`
          : `Budget restant : ${formatMoney(campaign.budgetRemainingCents, campaign.currency)} sur ${formatMoney(campaign.budgetCents, campaign.currency)}`}
      </span>
    </Link>
  );
}

/** Tableau de bord ShipBoost du vendeur (lecture seule : chiffres serveur). */
export default function BoostDashboardPage() {
  usePageBack({ fallbackHref: "/profile/settings/seller" });
  const { session } = useRequireSession();
  const [bucket, setBucket] = useState<Bucket>("active");
  const [totals, setTotals] = useState<Totals | null>(null);
  const list = usePaginatedList<Campaign>({
    enabled: Boolean(session),
    deps: [session?.user?.id, bucket],
    buildUrl: (cursor) => {
      const params = new URLSearchParams({ bucket });
      if (cursor) params.set("cursor", cursor);
      return `/api/boost/campaigns?${params}`;
    },
    extract: (json) => {
      const data = json as {
        campaigns?: Campaign[];
        nextCursor?: string | null;
        totals?: Totals | null;
      };
      if (data.totals) setTotals(data.totals);
      return { items: data.campaigns ?? [], nextCursor: data.nextCursor ?? null };
    },
  });
  if (!session) return <PageLoader />;

  const currency = list.items[0]?.currency ?? "USD";
  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-3 px-4 pt-1.5 pb-10">
      <div>
        <h1 className="font-heading text-[26px] leading-8 font-extrabold">ShipBoost</h1>
        <p className="mt-1 text-xs leading-[18px] text-muted-foreground">
          Impressions visibles réelles (carte vue au moins 1 seconde), clients touchés et ventes
          attribuées. Les estimations ne sont jamais garanties.
        </p>
      </div>
      {totals ? (
        <>
          <Stats
            className="rounded-2xl border border-[rgba(127,127,140,0.22)] bg-card px-2 py-3"
            items={[
              ["Impressions", totals.impressions],
              ["Touchés", totals.reach],
              ["J’aime", totals.likes],
              ["Commandes", totals.orders],
            ]}
          />
          <p className="text-xs text-muted-foreground">
            Ventes attribuées : {formatMoney(totals.revenueCents, currency)} · budgets engagés :{" "}
            {formatMoney(totals.budgetCents, currency)}
          </p>
        </>
      ) : null}
      <div
        role="group"
        aria-label="Campagnes affichées"
        className="flex gap-1 rounded-[14px] border border-[rgba(127,127,140,0.22)] p-1"
      >
        {TABS.map(([key, label]) => (
          <button
            key={key}
            type="button"
            aria-pressed={bucket === key}
            onClick={() => setBucket(key)}
            className={cn(
              "min-h-[38px] min-w-0 flex-1 cursor-pointer rounded-[10px] px-1 text-[13px] leading-tight font-bold outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
              bucket === key ? "bg-primary text-primary-foreground" : "hover:bg-muted",
            )}
          >
            {label}
            {totals ? ` · ${totals[key]}` : ""}
          </button>
        ))}
      </div>

      {list.loading ? (
        <div role="status" aria-label="Chargement" className="flex justify-center py-10">
          <Loader2 className="size-6 animate-spin text-primary" />
        </div>
      ) : list.items.length === 0 ? (
        <p className="px-3 py-10 text-center text-[13px] leading-[19px] text-balance text-muted-foreground">
          {TABS.find(([key]) => key === bucket)![2]}
        </p>
      ) : (
        list.items.map((campaign) => <CampaignCard key={campaign.id} campaign={campaign} />)
      )}
      {list.hasMore ? (
        <FeedLoadSentinel
          onVisible={list.loadMore}
          rootSelector=".app-main"
          resumeKey={`${list.items.length}:${list.loadingMore ? 1 : 0}`}
        />
      ) : null}
    </div>
  );
}
