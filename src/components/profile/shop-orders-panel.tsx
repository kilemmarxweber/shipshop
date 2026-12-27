"use client";

import { mediaCoverUrl } from "@/lib/media";

/**
 * Onglet « Commandes » du profil vendeur : l'essentiel des commandes de la
 * boutique choisie, sans passer par le menu. Scanner un QR, voir ce qui est
 * à préparer, ouvrir une commande ; la gestion complète reste sur
 * /shops/orders.
 */
import { useI18n } from "@/components/i18n-provider";
import { fetchJson } from "@/lib/fetch-json";
import { orderStep } from "@/lib/order-step";
import { orderStatusLabel } from "@/lib/order-status-label";
import { cn, formatMoney } from "@/lib/utils";
import { ChevronRight, CloudOff, Inbox, ListChecks, Loader2, QrCode, Receipt } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

export type ShopOrder = {
  id: string;
  shopId: string;
  status: string;
  totalCents: number;
  amountCents: number;
  currency?: string | null;
  createdAt?: string;
  fulfillmentType: string;
  deliveryStage?: string | null;
  courierId?: string | null;
  deliveryCommune: string | null;
  product: { title: string; images: string[] };
  buyer: { name: string };
  shop?: { name: string } | null;
};

/** Même liste que le compteur « en cours » du serveur. */
const OPEN = new Set(["PAID", "ASSIGNED", "FULFILLING", "OUT_FOR_DELIVERY", "READY_FOR_PICKUP", "AWAITING_CONFIRM"]);
const TO_PREPARE = new Set(["PAID", "ASSIGNED", "FULFILLING"]);
const MOVING = new Set(["OUT_FOR_DELIVERY", "READY_FOR_PICKUP"]);
const SHOWN = 15;

export async function loadShopOrders(shopId: string) {
  const scope = shopId || "all";
  const { res, data } = await fetchJson<{ orders?: ShopOrder[]; error?: string }>(
    `/api/orders?shopId=${encodeURIComponent(scope)}&status=all`,
    { cache: "no-store" },
  );
  if (!res.ok || !data) throw new Error(data?.error ?? "Commandes indisponibles");
  return data.orders ?? [];
}

export function openOrderCount(orders: ShopOrder[] | undefined) {
  return (orders ?? []).filter((order) => OPEN.has(order.status)).length;
}

function tone(status: string) {
  if (TO_PREPARE.has(status)) return "bg-primary/14 text-primary";
  if (MOVING.has(status)) return "bg-blue-500/14 text-blue-600 dark:text-blue-400";
  if (status === "AWAITING_CONFIRM") return "bg-amber-500/16 text-amber-700 dark:text-amber-400";
  if (status === "DELIVERED" || status === "PICKED_UP") return "bg-trust/14 text-trust";
  return "bg-[rgba(127,127,140,0.16)] text-muted-foreground";
}

function when(iso?: string) {
  if (!iso) return "";
  const date = new Date(iso);
  return new Date().toDateString() === date.toDateString()
    ? date.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })
    : date.toLocaleDateString("fr-FR", { day: "numeric", month: "short" });
}

export function ShopOrdersPanel({
  orders,
  loading,
  error,
  onRetry,
  multiShop,
}: {
  orders: ShopOrder[] | undefined;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  /** Plusieurs boutiques : le nom de la boutique sur chaque ligne. */
  multiShop: boolean;
}) {
  const { t } = useI18n();
  const [view, setView] = useState<"open" | "done">("open");
  const all = orders ?? [];
  const open = all.filter((order) => OPEN.has(order.status));
  const done = all.filter((order) => !OPEN.has(order.status));
  const list = view === "open" ? open : done;
  const counters = [
    { label: "À préparer", value: open.filter((o) => TO_PREPARE.has(o.status)).length, color: "text-primary" },
    { label: "En route / prêtes", value: open.filter((o) => MOVING.has(o.status)).length, color: "text-blue-600 dark:text-blue-400" },
    { label: "À confirmer", value: open.filter((o) => o.status === "AWAITING_CONFIRM").length, color: "text-amber-700 dark:text-amber-400" },
  ];
  const card = "border border-[rgba(127,127,140,0.22)] bg-card";

  return (
    <section aria-label="Commandes de la boutique" className="flex flex-col gap-3 px-4 pb-6 md:px-8">
      <div className="grid grid-cols-2 gap-2.5">
        <Link
          href="/shops/orders?scan=1"
          className="flex min-h-12 items-center justify-center gap-2 rounded-[14px] bg-primary px-3 text-sm font-extrabold text-primary-foreground no-underline transition-opacity hover:opacity-90"
        >
          <QrCode aria-hidden className="size-[18px]" />
          Scanner un QR
        </Link>
        <Link
          href="/shops/orders"
          className={cn("flex min-h-12 items-center justify-center gap-2 rounded-[14px] px-3 text-sm font-extrabold no-underline transition-colors hover:bg-muted", card)}
        >
          <ListChecks aria-hidden className="size-[18px]" />
          Toutes les commandes
        </Link>
      </div>

      <dl className="grid grid-cols-3 gap-2">
        {counters.map((row) => (
          <div key={row.label} className={cn("flex flex-col-reverse rounded-[14px] px-3 py-2.5", card)}>
            <dt className="text-[11px] leading-[14px] font-semibold text-muted-foreground">{row.label}</dt>
            <dd className={cn("text-[22px] leading-7 font-black tabular-nums", row.value ? row.color : "text-muted-foreground")}>
              {loading ? "…" : row.value}
            </dd>
          </div>
        ))}
      </dl>

      <div role="tablist" aria-label="Commandes" className={cn("flex gap-[3px] rounded-[14px] p-[3px]", card)}>
        {(
          [
            { key: "open", label: `En cours${open.length ? ` · ${open.length}` : ""}` },
            { key: "done", label: "Terminées" },
          ] as const
        ).map((tab) => (
          <button
            key={tab.key}
            type="button"
            role="tab"
            aria-selected={view === tab.key}
            onClick={() => setView(tab.key)}
            className={cn(
              "min-h-[38px] flex-1 cursor-pointer rounded-[11px] text-[13px] font-extrabold transition-colors",
              view === tab.key ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground",
            )}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {loading ? (
        <div role="status" aria-label="Chargement" className="flex justify-center py-8">
          <Loader2 className="size-6 animate-spin text-primary" />
        </div>
      ) : error && !orders ? (
        <button type="button" onClick={onRetry} className="flex cursor-pointer flex-col items-center gap-1.5 py-8 text-center">
          <CloudOff aria-hidden className="size-7 text-muted-foreground" />
          <span className="font-extrabold">Commandes indisponibles</span>
          <span className="text-sm font-bold text-primary">Réessayer</span>
        </button>
      ) : list.length === 0 ? (
        <div className="flex flex-col items-center gap-1.5 px-4 py-8 text-center">
          <Inbox aria-hidden className="size-7 text-muted-foreground" />
          <p className="font-extrabold">{view === "open" ? "Aucune commande en cours" : "Aucune commande terminée"}</p>
          <p className="max-w-xs text-[13px] leading-[18px] text-muted-foreground">
            {view === "open"
              ? "Les nouvelles commandes de ta boutique arrivent ici."
              : "Les commandes livrées, retirées ou annulées apparaissent ici."}
          </p>
        </div>
      ) : (
        <ul className="flex flex-col gap-2">
          {list.slice(0, SHOWN).map((order) => {
            const cover = mediaCoverUrl(order.product.images);
            const place =
              order.fulfillmentType === "PICKUP"
                ? "Retrait"
                : order.deliveryCommune
                  ? `Livraison · ${order.deliveryCommune}`
                  : "Livraison";
            return (
              <li key={order.id}>
                <Link
                  href={`/orders/${order.id}`}
                  className={cn("flex items-center gap-2.5 rounded-[14px] p-2.5 no-underline transition-colors hover:border-primary/50", card)}
                >
                  {cover ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={cover} alt="" className="size-[52px] shrink-0 rounded-[10px] object-cover" />
                  ) : (
                    <span className="grid size-[52px] shrink-0 place-items-center rounded-[10px] bg-[rgba(127,127,140,0.18)]">
                      <Receipt aria-hidden className="size-5 text-muted-foreground" />
                    </span>
                  )}
                  <span className="flex min-w-0 flex-1 flex-col gap-1">
                    <span className="flex items-center gap-2">
                      <span className="min-w-0 flex-1 truncate text-sm font-extrabold">{order.product.title}</span>
                      <span className="shrink-0 text-[13px] font-extrabold tabular-nums">
                        {formatMoney(order.totalCents || order.amountCents, order.currency ?? undefined)}
                      </span>
                    </span>
                    <span className="truncate text-xs text-muted-foreground">
                      {order.buyer.name} · {place}
                      {multiShop && order.shop?.name ? ` · ${order.shop.name}` : ""}
                    </span>
                    <span className="flex items-center gap-2">
                      <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-extrabold", tone(order.status))}>
                        {orderStatusLabel(t, orderStep(order))}
                      </span>
                      <span className="text-[11px] text-muted-foreground">{when(order.createdAt)}</span>
                    </span>
                  </span>
                  <ChevronRight aria-hidden className="size-[18px] shrink-0 text-muted-foreground" />
                </Link>
              </li>
            );
          })}
        </ul>
      )}

      {list.length > SHOWN ? (
        <Link href="/shops/orders" className="self-center py-2 text-sm font-extrabold text-primary no-underline">
          Voir les {list.length} commandes
        </Link>
      ) : null}
    </section>
  );
}
