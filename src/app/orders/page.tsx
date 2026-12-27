"use client";

import { askConfirm } from "@/lib/confirm";
import { mediaCoverUrl } from "@/lib/media";

import { variantLabel as orderVariant } from "@/lib/cart-variant";
import { usePageBack } from "@/components/back-nav-context";
import { useI18n } from "@/components/i18n-provider";
import { ListSkeleton } from "@/components/motion/skeleton";
import {
  formatDay,
  preorderStageLabel,
  variantLabel,
} from "@/components/shipdeal/preorder-ui";
import { fetchJson } from "@/lib/fetch-json";
import {
  ORDER_UPDATED_EVENT,
  ORDER_UPDATED_STORAGE_KEY,
} from "@/lib/order-events";
import { orderStep } from "@/lib/order-step";
import { orderStepLabel, shipmentStep } from "@/lib/order-status-label";
import type { ShipmentStatus } from "@/lib/shipments/rules";
import { useRequireSession } from "@/lib/use-require-session";
import { cn, formatMoney } from "@/lib/utils";
import { notifyWalletUpdated } from "@/lib/wallet-events";
import { Trash2 } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";

type Order = {
  optionColor?: string | null;
  optionSize?: string | null;
  id: string;
  amountCents: number;
  totalCents?: number;
  currency?: string;
  status: string;
  fulfillmentType?: string;
  deliveryStage?: string | null;
  courierId?: string | null;
  courierPickedUpAt?: string | null;
  createdAt: string;
  product: { title: string; images: string[] };
  shop: { name: string };
  handover?: { shipment?: { id: string; status: ShipmentStatus } | null } | null;
  checkoutId?: string | null;
};

type Period = "7d" | "30d" | "90d" | "all";
type Tab = "active" | "history" | "preorders";

/** Précommande ShipDeal (acheteur) : suivie sur `/deal/<token>`. */
type Preorder = {
  id: string;
  token: string;
  status: string;
  stage: string | null;
  quantity: number;
  totalCents: number;
  currency: string;
  optionColor: string | null;
  optionSize: string | null;
  estimatedReadyAt: string | null;
  delayedAt: string | null;
  product: { title: string; images: string[] };
  shop: { name: string };
};

const OFFER_LABEL: Record<string, string> = {
  PENDING: "À payer",
  COUNTERED: "Contre-offre",
  ACCEPTED: "À payer",
  EXPIRED: "Expirée",
  CANCELLED: "Annulée",
  REJECTED: "Refusée",
  DRAFT: "Brouillon",
};

function preorderTone(row: Preorder) {
  if (row.status !== "PAID") {
    return ["PENDING", "ACCEPTED", "COUNTERED"].includes(row.status)
      ? "bg-primary/15 text-primary"
      : "bg-muted/40 text-muted-foreground";
  }
  switch (row.stage) {
    case "READY":
    case "DELIVERY_FEE_PENDING":
      return "bg-trust/15 text-trust";
    case "COMPLETED":
      return "bg-trust/15 text-trust";
    case "CANCELLED":
    case "UNAVAILABLE":
    case "REFUNDED":
      return "bg-muted/40 text-muted-foreground";
    case "CANCEL_REQUESTED":
      return "bg-destructive/15 text-destructive";
    default:
      return "bg-amber-500/15 text-amber-400";
  }
}

const CANCELLABLE = new Set(["PAID", "ASSIGNED", "FULFILLING", "READY_FOR_PICKUP"]);

const STATUS_TONE: Record<string, string> = {
  PAID: "bg-amber-500/15 text-amber-400",
  READY_FOR_PICKUP: "bg-amber-500/15 text-amber-400",
  AWAITING_CONFIRM: "bg-amber-500/15 text-amber-400",
  DELIVERED: "bg-trust/15 text-trust",
  PICKED_UP: "bg-trust/15 text-trust",
  FULFILLING: "bg-primary/15 text-primary",
  OUT_FOR_DELIVERY: "bg-primary/15 text-primary",
  ASSIGNED: "bg-primary/15 text-primary",
  COURIER_TO_SHOP: "bg-primary/15 text-primary",
  COLLECTED: "bg-primary/15 text-primary",
  NEAR: "bg-primary/15 text-primary",
  ARRIVED: "bg-primary/15 text-primary",
  OTHER: "bg-primary/15 text-primary",
  FAILED: "bg-destructive/15 text-destructive",
  RETURNED: "bg-destructive/15 text-destructive",
  REFUNDED: "bg-muted/40 text-muted-foreground",
  CANCELLED: "bg-muted/40 text-muted-foreground",
};

const withShipment = (order: Order) => ({ ...order, shipment: order.handover?.shipment });

const needsBuyer = (order: Order) =>
  order.status === "AWAITING_CONFIRM" ||
  ["QUOTED", "ARRIVED", "AT_PARTNER"].includes(shipmentStep(withShipment(order)) ?? "");

function readOrders(period: Period, tab: Tab) {
  return fetchJson<{ orders?: Order[]; error?: string }>(
    `/api/orders?period=${period}&status=${tab}`,
    { cache: "no-store" },
  );
}

/** Mes commandes (achats) : en cours / historique, par période. */
export default function OrdersPage() {
  usePageBack({ fallbackHref: "/profile/settings" });
  const { t } = useI18n();
  const { session } = useRequireSession();
  const userId = session?.user?.id;
  const [orders, setOrders] = useState<Order[] | null>(null);
  const [period, setPeriod] = useState<Period>("30d");
  const [tab, setTab] = useState<Tab>("active");
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const [preorders, setPreorders] = useState<Preorder[] | null>(null);

  const refresh = useCallback(
    async (quiet = false) => {
      if (tab === "preorders") {
        const { res, data } = await fetchJson<{ deals?: Preorder[]; error?: string }>(
          "/api/shipdeals?role=buyer&mode=PREORDER",
          { cache: "no-store" },
        );
        if (!res.ok) {
          if (!quiet) {
            toast.error(data?.error ?? "Impossible de charger tes précommandes");
          }
          setPreorders((prev) => prev ?? []);
          return;
        }
        setPreorders(data?.deals ?? []);
        return;
      }
      const { res, data } = await readOrders(period, tab);
      if (!res.ok) {
        if (!quiet) {
          toast.error(data?.error ?? "Impossible de charger tes commandes");
        }
        setOrders((prev) => prev ?? []);
        return;
      }
      const list = data?.orders ?? [];
      // À confirmer ou à accepter d'abord : c'est l'acheteur qui doit agir.
      list.sort((a, b) => Number(needsBuyer(b)) - Number(needsBuyer(a)));
      setOrders(list);
    },
    [period, tab],
  );

  useEffect(() => {
    if (!userId) return;
    const quiet = () => void refresh(true).catch(() => undefined);
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible" && tab === "active") quiet();
    }, 5000);
    const onShow = () => {
      if (document.visibilityState === "visible") quiet();
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key === ORDER_UPDATED_STORAGE_KEY && event.newValue) quiet();
    };
    // 1er chargement : message d'erreur visible ; les relectures restent muettes.
    const first = window.setTimeout(() => void refresh().catch(() => undefined), 0);
    document.addEventListener("visibilitychange", onShow);
    window.addEventListener(ORDER_UPDATED_EVENT, quiet);
    window.addEventListener("storage", onStorage);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onShow);
      window.removeEventListener(ORDER_UPDATED_EVENT, quiet);
      window.removeEventListener("storage", onStorage);
    };
  }, [userId, tab, refresh]);

  async function cancelOrder(orderId: string) {
    if (!(await askConfirm({ title: "Annuler la commande ?", description: "Le paiement revient sur ton portefeuille.", confirmLabel: "Annuler la commande" }))) return;
    setCancellingId(orderId);
    const { res, data } = await fetchJson<{ error?: string }>(
      `/api/orders/${orderId}`,
      { method: "DELETE" },
    );
    setCancellingId(null);
    if (!res.ok) {
      toast.error(data?.error ?? "Annulation impossible");
      return;
    }
    toast.success("Commande annulée — remboursement effectué");
    notifyWalletUpdated();
    await refresh();
  }

  return (
    <div className="mx-auto w-full max-w-2xl px-4 pt-3.5 pb-8">
      <div className="mb-4 flex items-end justify-between gap-3 px-1">
        <h1 className="font-heading text-[28px] leading-[34px] font-extrabold tracking-tight">
          Mes commandes
        </h1>
        <Link href="/cart" className="pb-1 text-xs font-semibold text-primary">
          Voir le panier
        </Link>
      </div>

      <div className="mb-3 flex gap-1 rounded-xl border border-border bg-surface p-1">
        {(
          [
            ["active", "En cours"],
            ["history", "Historique"],
            ["preorders", "Précommandes"],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            aria-pressed={tab === key}
            onClick={() => setTab(key)}
            className={cn(
              "flex-1 cursor-pointer rounded-lg py-2 text-xs font-semibold",
              tab === key
                ? "bg-foreground/10 text-foreground"
                : "text-muted-foreground",
            )}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === "preorders" ? null : (
      <div className="h-scroll mb-3 gap-1.5">
        {(
          [
            ["7d", "7 j"],
            ["30d", "30 j"],
            ["90d", "90 j"],
            ["all", "Tout"],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            aria-pressed={period === key}
            onClick={() => setPeriod(key)}
            className={cn(
              "cursor-pointer rounded-lg px-2.5 py-1 text-[11px] font-semibold whitespace-nowrap",
              period === key
                ? "bg-primary text-white"
                : "bg-muted/40 text-muted-foreground",
            )}
          >
            {label}
          </button>
        ))}
      </div>
      )}

      {tab === "preorders" ? (
        preorders === null ? (
          <ListSkeleton rows={3} className="pt-2" />
        ) : preorders.length === 0 ? (
          <p className="py-8 text-center text-sm text-muted-foreground">
            Aucune précommande
          </p>
        ) : (
          <ul className="space-y-2">
            {preorders.map((row) => {
              const variant = variantLabel(row.optionColor, row.optionSize);
              const eta =
                row.status === "PAID" &&
                ["SUPPLY_PENDING", "SUPPLYING", "PARTIALLY_RECEIVED", "RECEIVED"].includes(
                  row.stage ?? "",
                )
                  ? formatDay(row.estimatedReadyAt)
                  : null;
              return (
                <li key={row.id}>
                  <Link
                    href={`/deal/${row.token}`}
                    className="flex items-center gap-3 rounded-2xl border border-border bg-surface p-3"
                  >
                    <div
                      className="size-11 shrink-0 rounded-xl bg-surface-2 bg-cover bg-center"
                      style={
                        mediaCoverUrl(row.product.images)
                          ? { backgroundImage: `url(${mediaCoverUrl(row.product.images)})` }
                          : undefined
                      }
                    />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold">
                        {row.product.title}
                      </p>
                      <p className="truncate text-[11px] text-muted-foreground">
                        {row.shop.name} · {formatMoney(row.totalCents, row.currency)}
                        {row.quantity > 1 ? ` · ${row.quantity} u.` : ""}
                        {variant ? ` · ${variant}` : ""}
                      </p>
                      {eta ? (
                        <p className="text-[11px] text-muted-foreground">
                          {row.delayedAt ? "Reporté · " : ""}prévu le {eta}
                        </p>
                      ) : null}
                    </div>
                    <span
                      className={cn(
                        "shrink-0 rounded-lg px-2 py-1 text-[10px] font-bold",
                        preorderTone(row),
                      )}
                    >
                      {row.status === "PAID"
                        ? preorderStageLabel(row.stage)
                        : (OFFER_LABEL[row.status] ?? row.status)}
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        )
      ) : orders === null ? (
        <ListSkeleton rows={4} className="pt-2" />
      ) : orders.length === 0 ? (
        <p className="py-8 text-center text-sm text-muted-foreground">
          Aucune commande
        </p>
      ) : (
        <ul className="space-y-2">
          {orders.map((o) => {
            // Colis chez le livreur : le serveur refuse l'annulation.
            const canCancel = CANCELLABLE.has(o.status) && !o.courierPickedUpAt;
            const step = shipmentStep(withShipment(o));
            const total = o.totalCents ?? o.amountCents;
            return (
              <li
                key={o.id}
                className="flex items-center gap-3 rounded-2xl border border-border bg-surface p-3"
              >
                <Link href={`/orders/${o.id}`} className="contents">
                  <div
                    className="size-11 shrink-0 rounded-xl bg-surface-2 bg-cover bg-center"
                    style={
                      mediaCoverUrl(o.product.images)
                        ? { backgroundImage: `url(${mediaCoverUrl(o.product.images)})` }
                        : undefined
                    }
                  />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold">
                      {o.product.title}
                    </p>
                    {orderVariant(o) ? (
                      <p className="text-[11px] text-muted-foreground">{orderVariant(o)}</p>
                    ) : null}
                    <p className="text-[11px] text-muted-foreground">
                      {o.shop.name} · {formatMoney(total, o.currency)}
                      {o.fulfillmentType === "DELIVERY"
                        ? o.handover?.shipment
                          ? " · Envoi vers une autre ville"
                          : " · Livraison"
                        : o.fulfillmentType === "PICKUP"
                          ? " · Retrait"
                          : ""}
                    </p>
                  </div>
                </Link>
                <div className="flex flex-col items-end gap-1.5">
                  {o.checkoutId ? (
                    <Link href={`/orders/checkout/${o.checkoutId}`} className="text-[10px] font-semibold text-primary">
                      Suivi complet
                    </Link>
                  ) : null}
                  <Link
                    href={`/orders/${o.id}`}
                    className={cn(
                      "rounded-lg px-2 py-1 text-[10px] font-bold",
                      STATUS_TONE[step ? (step === "QUOTED" ? "AWAITING_CONFIRM" : o.status) : orderStep(o)],
                    )}
                  >
                    {orderStepLabel(t, withShipment(o))}
                  </Link>
                  {canCancel && tab === "active" ? (
                    <button
                      type="button"
                      disabled={cancellingId === o.id}
                      onClick={() => void cancelOrder(o.id)}
                      className="inline-flex cursor-pointer items-center gap-1 text-[10px] font-semibold text-muted-foreground hover:text-destructive"
                    >
                      <Trash2 className="size-3" />
                      {cancellingId === o.id ? "…" : "Annuler"}
                    </button>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
