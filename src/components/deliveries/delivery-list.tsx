"use client";

import { ChangeCourierDialog } from "@/components/deliveries/change-courier-dialog";
import { Badge, Card, EmptyState, ErrorState, Loading, Muted } from "@/components/shop-users/ui";
import { dayFilterText, dayRange, type DayFilter } from "@/lib/day-filter";
import { fetchJson } from "@/lib/fetch-json";
import { plural } from "@/lib/shop-users-client";
import { useResource } from "@/lib/use-resource";
import { formatMoney } from "@/lib/utils";
import { ArrowLeftRight, Bike, CheckCheck, CircleCheck, Clock, Package } from "lucide-react";
import { useState } from "react";

export type DeliveryState = "ongoing" | "delivered";

type Delivery = {
  id: string;
  title: string;
  image: string | null;
  quantity: number;
  shop: string;
  commune: string | null;
  stageLabel: string;
  confirmed: boolean;
  orderedAt: string;
  deliveredAt: string | null;
  /** Vue livreur. */
  gainCents?: number;
  currency?: string;
  /** Vue partenaire. */
  courier?: { id: string; name: string } | null;
  /** Vue partenaire : colis pas encore récupéré, le livreur peut changer. */
  canChangeCourier?: boolean;
};

type DeliveryPage = { items: Delivery[]; page: number; total: number; hasMore: boolean };

/** Sans `partnerId` : mes propres courses de livreur. */
export type DeliveryScope = { partnerId?: string; courierId?: string };

/** « 12 déc. · 14:32 » (avec l'année si ce n'est pas celle en cours). */
export function formatDayTime(iso: string) {
  const date = new Date(iso);
  const sameYear = date.getFullYear() === new Date().getFullYear();
  const day = date.toLocaleDateString("fr-FR", {
    day: "numeric",
    month: "short",
    ...(sameYear ? {} : { year: "numeric" }),
  });
  return `${day} · ${date.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })}`;
}

async function loadPage(base: string, page: number) {
  const { res, data } = await fetchJson<DeliveryPage & { error?: string }>(
    `${base}&page=${page}`,
    { cache: "no-store" },
  );
  if (!res.ok || !data) {
    throw new Error(data?.error ?? "Pas de connexion. Réessaie dans un instant.");
  }
  return data;
}

/** Courses d'un livreur ou d'un partenaire, filtrées par date, page par page. */
export function DeliveryList({
  scope,
  state,
  filter,
}: {
  scope: DeliveryScope;
  state: DeliveryState;
  filter: DayFilter;
}) {
  const { from, to } = dayRange(filter);
  const params = new URLSearchParams({ state });
  if (from) params.set("from", from.toISOString());
  if (to) params.set("to", to.toISOString());
  if (scope.courierId) params.set("courierId", scope.courierId);
  const path = scope.partnerId
    ? `/api/partners/${encodeURIComponent(scope.partnerId)}/deliveries`
    : "/api/courier/deliveries";
  const url = `${path}?${params}`;

  const first = useResource(url, () => loadPage(url, 1));
  const [more, setMore] = useState<{ url: string; last: DeliveryPage; items: Delivery[] } | null>(
    null,
  );
  const [busy, setBusy] = useState(false);
  const [moreError, setMoreError] = useState<string | null>(null);
  const [changing, setChanging] = useState<Delivery | null>(null);
  const next = more?.url === url ? more : null;

  if (first.loading) return <Loading />;
  if (!first.data) {
    return <ErrorState message={first.error ?? "Chargement impossible"} onRetry={first.retry} />;
  }
  const last = next?.last ?? first.data;
  const items = [...first.data.items, ...(next?.items ?? [])];
  const when = dayFilterText(filter);
  const ongoing = state === "ongoing";

  if (!items.length) {
    const title = ongoing ? "Aucune course en cours" : "Aucune course livrée";
    return (
      <EmptyState
        icon={ongoing ? Bike : CheckCheck}
        title={when ? `${title} ${when}` : title}
        body={when ? "« Tout » affiche toutes les dates." : undefined}
      />
    );
  }

  async function loadMore() {
    setBusy(true);
    setMoreError(null);
    try {
      const page = await loadPage(url, last.page + 1);
      setMore({ url, last: page, items: [...(next?.items ?? []), ...page.items] });
    } catch (error) {
      setMoreError(error instanceof Error ? error.message : "Chargement impossible");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <p className="text-[13px] font-bold text-muted-foreground">
        {ongoing
          ? plural(first.data.total, "course en cours", "courses en cours")
          : plural(first.data.total, "course livrée", "courses livrées")}
        {when ? ` ${when}` : ""}
      </p>
      <ul className="flex flex-col gap-3">
        {items.map((item) => (
          <li key={item.id}>
            <DeliveryRow
              item={item}
              ongoing={ongoing}
              showCourier={!scope.courierId}
              onChangeCourier={() => setChanging(item)}
            />
          </li>
        ))}
      </ul>
      {moreError ? <Muted>{moreError}</Muted> : null}
      {last.hasMore ? (
        <button
          type="button"
          disabled={busy}
          onClick={() => void loadMore()}
          className="min-h-11 cursor-pointer rounded-[14px] border border-[rgba(127,127,140,0.22)] bg-card text-sm font-extrabold text-primary outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-60"
        >
          {busy ? "…" : `Voir plus (${first.data.total - items.length})`}
        </button>
      ) : null}
      {changing ? (
        <ChangeCourierDialog
          orderId={changing.id}
          title={changing.title}
          onClose={() => setChanging(null)}
          onDone={() => {
            setMore(null);
            first.reload();
          }}
        />
      ) : null}
    </>
  );
}

function DeliveryRow({
  item,
  ongoing,
  showCourier,
  onChangeCourier,
}: {
  item: Delivery;
  ongoing: boolean;
  showCourier: boolean;
  onChangeCourier: () => void;
}) {
  return (
    <Card className="flex-row items-start p-3">
      {item.image ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={item.image}
          alt=""
          loading="lazy"
          className="size-[54px] shrink-0 rounded-xl bg-[rgba(127,127,140,0.14)] object-cover"
        />
      ) : (
        <span className="grid size-[54px] shrink-0 place-items-center rounded-xl bg-[rgba(127,127,140,0.14)] text-muted-foreground">
          <Package aria-hidden className="size-[22px]" />
        </span>
      )}
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <p className="line-clamp-2 text-[15px] leading-5 font-extrabold break-words">
          {item.title}
          {item.quantity > 1 ? ` × ${item.quantity}` : ""}
        </p>
        <Muted>{item.commune ? `${item.shop} → ${item.commune}` : item.shop}</Muted>
        {showCourier && item.courier ? (
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <p className="text-[13px] leading-[18px] font-bold break-words">
              Livreur : {item.courier.name}
            </p>
            {ongoing && item.canChangeCourier ? (
              <button
                type="button"
                onClick={onChangeCourier}
                className="inline-flex min-h-8 cursor-pointer items-center gap-1 rounded-lg border border-border px-2 text-xs font-bold text-primary hover:bg-muted"
              >
                <ArrowLeftRight className="size-3.5" aria-hidden />
                Changer de livreur
              </button>
            ) : null}
          </div>
        ) : null}
        <Muted>
          {!ongoing && item.deliveredAt
            ? `Livrée le ${formatDayTime(item.deliveredAt)}`
            : `Commandée le ${formatDayTime(item.orderedAt)}`}
        </Muted>
        <div className="mt-1 flex flex-wrap items-center justify-between gap-1.5">
          {ongoing ? (
            <Badge tone="orange" label={item.stageLabel} />
          ) : item.confirmed ? (
            <Badge tone="green" icon={CircleCheck} label="Livrée" />
          ) : (
            <Badge tone="orange" icon={Clock} label="Le client doit confirmer" />
          )}
          {item.gainCents !== undefined ? (
            <span className="text-[15px] font-extrabold text-trust tabular-nums">
              {formatMoney(item.gainCents, item.currency)}
            </span>
          ) : null}
        </div>
      </div>
    </Card>
  );
}
