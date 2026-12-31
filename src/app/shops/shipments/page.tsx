"use client";

import { Loader2, Package } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { usePageBack } from "@/components/back-nav-context";
import { ShopMultiPicker } from "@/components/seller/shop-multi-picker";
import { ShipButton } from "@/components/ship-button";
import { MODE_ICON } from "@/components/shipments/parts";
import { ShipmentDialog } from "@/components/shipments/shipment-dialog";
import type { ShopPickerShop } from "@/components/shop-picker";
import { fetchJson } from "@/lib/fetch-json";
import { formatEstimate, formatWeight } from "@/lib/product-measures";
import { OWN_PURCHASE, SHIPMENT_STATUS_LABEL, type ShipmentStatus, type ShipmentView } from "@/lib/shipments/rules";
import { MODE_LABEL } from "@/lib/transport/rules";
import { useRequireSession } from "@/lib/use-require-session";
import { cn, formatMoney } from "@/lib/utils";
import { fetchMyShops } from "@/lib/my-shops";

type Scope = "open" | "done";

/** Ce que la boutique doit faire ensuite ; le reste attend quelqu'un d'autre. */
const NEXT: Partial<Record<ShipmentStatus, string>> = {
  TO_WEIGH: "Peser le colis",
  DECLINED: "Proposer un autre prix",
  READY: "Remettre au transporteur",
  IN_TRANSIT: "Signaler l’arrivée",
};
const GROUPS: { title: string; statuses: ShipmentStatus[] }[] = [
  { title: "À faire", statuses: ["TO_WEIGH", "DECLINED", "READY"] },
  { title: "En attente du client", statuses: ["QUOTED"] },
  { title: "En route", statuses: ["IN_TRANSIT", "ARRIVED"] },
  { title: "Chez le partenaire", statuses: ["AT_PARTNER", "TO_DELIVER", "DELIVERING"] },
];

function Shipments() {
  usePageBack({ fallbackHref: "/profile/settings/seller" });
  const { session } = useRequireSession();
  const userId = session?.user?.id;
  const router = useRouter();
  /** Ouvert depuis une notification ou une commande. */
  const openId = useSearchParams().get("id");
  const [shops, setShops] = useState<ShopPickerShop[]>([]);
  const [platform, setPlatform] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [scope, setScope] = useState<Scope>("open");
  const [data, setData] = useState<{ key: string; list: ShipmentView[] } | null>(null);
  const [failed, setFailed] = useState(false);
  const key = `${scope}:${picked.join(",")}`;
  const latest = useRef(key);

  const load = useCallback(async () => {
    const { res, data: next } = await fetchJson<{ shipments?: ShipmentView[] }>(
      `/api/shipments?scope=${scope}&shopId=${encodeURIComponent(picked.join(","))}`,
      { cache: "no-store" },
    );
    if (latest.current !== key) return;
    setFailed(!res.ok);
    if (res.ok) setData({ key, list: next?.shipments ?? [] });
  }, [scope, picked, key]);

  useEffect(() => {
    if (!userId) return;
    void fetchMyShops<{ shops?: ShopPickerShop[]; isPlatformOwner?: boolean }>().then(
      ({ res, data: next }) => {
        if (!res.ok) return;
        setShops(next?.shops ?? []);
        setPlatform(Boolean(next?.isPlatformOwner));
      },
    );
  }, [userId]);

  useEffect(() => {
    latest.current = key;
    if (!userId) return;
    const refresh = () => {
      if (document.visibilityState === "visible") void load().catch(() => setFailed(true));
    };
    refresh();
    const timer = window.setInterval(refresh, 10_000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [userId, key, load]);

  const list = data?.key === key ? data.list : null;
  const open = (id: string | null) =>
    router.replace(id ? `/shops/shipments?id=${id}` : "/shops/shipments", { scroll: false });

  function body() {
    if (!list) {
      return failed ? (
        <div role="alert" className="mx-auto w-full max-w-sm space-y-3 py-8 text-center text-sm">
          <p className="text-muted-foreground">Expéditions impossibles à charger. Vérifie ta connexion.</p>
          <ShipButton label="Réessayer" variant="ghost" onClick={() => void load().catch(() => setFailed(true))} />
        </div>
      ) : (
        <div role="status" aria-label="Chargement" className="flex justify-center py-10">
          <Loader2 className="size-7 animate-spin text-primary" />
        </div>
      );
    }
    if (list.length === 0) {
      return (
        <p className="mx-auto max-w-md py-10 text-center text-sm leading-relaxed text-muted-foreground">
          {scope === "open"
            ? "Aucune expédition en cours. Quand un client d’une autre ville commande, son colis apparaît ici pour être pesé."
            : "Aucune expédition terminée."}
        </p>
      );
    }
    const groups = scope === "open" ? GROUPS : [{ title: "", statuses: ["RECEIVED", "CANCELLED"] as ShipmentStatus[] }];
    return groups.map(({ title, statuses }) => {
      const rows = list.filter((row) => statuses.includes(row.status));
      if (rows.length === 0) return null;
      return (
        <section key={title} aria-label={title || "Terminées"} className="space-y-2">
          {title ? (
            <h2 className="text-sm font-extrabold">
              {title} <span className="text-muted-foreground">({rows.length})</span>
            </h2>
          ) : null}
          <div className="grid grid-cols-1 items-start gap-3 lg:grid-cols-2">
            {rows.map((row) => (
              <Row key={row.id} row={row} showShop={shops.length > 1} onOpen={() => open(row.id)} />
            ))}
          </div>
        </section>
      );
    });
  }

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-4 px-4 pt-1.5 pb-8 md:px-8">
      <div>
        <h1 className="font-heading text-[26px] leading-tight font-extrabold">Expéditions</h1>
        <p className="mt-1 text-xs text-muted-foreground">
          Colis vers une autre ville : pèse, fais accepter le prix, remets au transporteur.
        </p>
      </div>
      {shops.length > 1 ? (
        <ShopMultiPicker
          shops={shops}
          value={picked}
          onChange={setPicked}
          allLabel={platform ? "Tous les Business" : "Tous mes Business"}
          showOwner={platform}
        />
      ) : null}
      <div className="flex gap-1 rounded-xl border border-border bg-surface p-1 sm:max-w-sm">
        {(
          [
            ["open", "En cours"],
            ["done", "Terminées"],
          ] as const
        ).map(([value, label]) => (
          <button
            key={value}
            type="button"
            aria-pressed={scope === value}
            onClick={() => setScope(value)}
            className={cn(
              "min-h-10 flex-1 cursor-pointer rounded-lg text-sm font-semibold",
              scope === value ? "bg-foreground/10" : "text-muted-foreground",
            )}
          >
            {label}
          </button>
        ))}
      </div>
      {body()}
      {openId && userId ? (
        <ShipmentDialog key={openId} id={openId} onClose={() => open(null)} onChanged={() => void load()} />
      ) : null}
    </div>
  );
}

function Row({ row, showShop, onOpen }: { row: ShipmentView; showShop: boolean; onOpen: () => void }) {
  const { quote, orders, status } = row;
  const Icon = MODE_ICON[quote?.mode ?? row.preferredMode];
  const weight = quote ? formatWeight(quote.weightGrams) : formatEstimate(row.estimatedWeight);
  /** Son propre achat : c'est la boutique, ou un autre admin, qui s'en occupe. */
  const mine = row.role === "BUYER";
  const next = mine ? undefined : NEXT[status];
  const image = orders.find((order) => order.image)?.image;
  return (
    <article className="flex min-w-0 flex-col gap-3 rounded-2xl border border-border bg-card p-3">
      <div className="flex gap-3">
        {image ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={image} alt="" className="size-12 shrink-0 rounded-xl object-cover" />
        ) : (
          <span className="grid size-12 shrink-0 place-items-center rounded-xl bg-muted">
            <Package aria-hidden className="size-5 text-muted-foreground" />
          </span>
        )}
        <div className="min-w-0 flex-1 space-y-0.5 text-xs text-muted-foreground">
          <h3 className="line-clamp-2 text-sm font-extrabold break-words text-foreground">
            {orders[0]?.title}
            {orders.length > 1 ? ` + ${orders.length - 1} article${orders.length > 2 ? "s" : ""}` : ""}
          </h3>
          <p>
            {row.from} → {row.to}
            {showShop ? ` · ${row.shop.name}` : ""}
          </p>
          <p className="flex flex-wrap items-center gap-x-1.5">
            <Icon aria-hidden className="size-3.5" />
            {MODE_LABEL[quote?.mode ?? row.preferredMode]}
            {weight ? ` · ${quote ? "" : "estimé "}${weight}` : ""}
            {quote ? ` · ${formatMoney(quote.amountCents, quote.currency)}` : ""}
          </p>
          <p className={cn("font-bold", next ? "text-primary" : "text-foreground")}>{SHIPMENT_STATUS_LABEL[status]}</p>
          {mine ? <p>{OWN_PURCHASE}</p> : null}
        </div>
      </div>
      <div className="flex gap-2">
        {mine ? null : (
          <button
            type="button"
            onClick={onOpen}
            className={cn(
              "ss-press min-h-10 flex-1 cursor-pointer rounded-[10px] px-3 text-sm font-bold",
              next ? "bg-primary text-primary-foreground" : "border border-border hover:bg-muted",
            )}
          >
            {next ?? "Voir le détail"}
          </button>
        )}
        {orders[0] ? (
          <Link
            href={`/orders/${orders[0].id}`}
            className="inline-flex min-h-10 items-center rounded-[10px] border border-border px-3 text-sm font-bold no-underline hover:bg-muted"
          >
            {mine ? "Voir ma commande" : "Commande"}
          </Link>
        ) : null}
      </div>
    </article>
  );
}

export default function ShipmentsPage() {
  return (
    <Suspense>
      <Shipments />
    </Suspense>
  );
}
