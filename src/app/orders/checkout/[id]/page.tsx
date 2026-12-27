"use client";

/** Suivi d'une commande de plusieurs boutiques : un seul QR, chaque mission et chaque envoi. */
import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";

import { usePageBack } from "@/components/back-nav-context";
import { PageLoader } from "@/components/page-loader";
import type { TrackedMission, TrackedShipment } from "@/lib/delivery/checkout-tracking";
import { fetchJson } from "@/lib/fetch-json";
import { qrImageUrl } from "@/lib/handover";
import { useRequireSession } from "@/lib/use-require-session";
import { cn, formatMoney } from "@/lib/utils";

type Line = {
  id: string;
  title: string;
  image: string | null;
  currency: string;
  status: string;
  shippingCents: number;
  totalCents: number;
  scanned: boolean;
  received: boolean;
  shipment: boolean;
  stage: string | null;
  etaAt: string | null;
  parcel: number | null;
};

type Checkout = {
  reference: string;
  progress: { total: number; received: number; status: string };
  createdAt: string;
  qrPayload: string;
  shops: { id: string; name: string; city: string | null; code: string; orders: Line[] }[];
  missions: TrackedMission[];
  shipments: TrackedShipment[];
};

const DROPPED = new Set(["CANCELLED", "REFUNDED"]);

const when = (value: string) =>
  new Date(value).toLocaleString("fr-FR", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/** « 12 $ + 5 000 FC » : les devises ne s'additionnent pas. */
function money(amounts: { cents: number; currency: string }[]) {
  const sums = new Map<string, number>();
  for (const { cents, currency } of amounts) sums.set(currency, (sums.get(currency) ?? 0) + cents);
  return [...sums].map(([currency, cents]) => formatMoney(cents, currency)).join(" + ") || "—";
}

function lineState(line: Line) {
  if (line.received) return "Reçu";
  if (DROPPED.has(line.status)) return "Remboursé";
  if (line.scanned) return "Scanné : à confirmer";
  if (line.shipment) return "Envoi vers une autre ville";
  return line.stage ?? "À retirer en boutique";
}

export default function CheckoutTrackingPage() {
  usePageBack({ fallbackHref: "/orders" });
  const { id } = useParams<{ id: string }>();
  const { session } = useRequireSession();
  const userId = session?.user?.id;
  const [checkout, setCheckout] = useState<Checkout | null>(null);
  const [failed, setFailed] = useState<string | null>(null);

  const load = useCallback(async () => {
    const { res, data } = await fetchJson<{ checkout?: Checkout; error?: string }>(
      `/api/checkouts/${encodeURIComponent(id)}`,
      { cache: "no-store" },
    );
    if (res.ok && data?.checkout) {
      setCheckout(data.checkout);
      setFailed(null);
    } else {
      setFailed(data?.error ?? "Commande introuvable");
    }
  }, [id]);

  useEffect(() => {
    if (!userId) return;
    const quiet = () => void load().catch(() => undefined);
    const first = window.setTimeout(quiet, 0);
    // Suit les scans des boutiques et des livreurs pendant que la page est ouverte.
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") quiet();
    }, 8000);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(timer);
    };
  }, [userId, load]);

  if (!checkout) {
    return failed ? <p className="py-10 text-center text-sm text-muted-foreground">{failed}</p> : <PageLoader />;
  }

  const lines = checkout.shops.flatMap((shop) => shop.orders).filter((line) => !DROPPED.has(line.status));
  const collects = checkout.missions.filter((mission) => mission.kind === "COLLECT" && !mission.refunded);
  const transport = checkout.shipments.flatMap((row) =>
    row.transportCents && row.currency ? [{ cents: row.transportCents, currency: row.currency }] : [],
  );
  const percent = checkout.progress.total ? Math.round((checkout.progress.received / checkout.progress.total) * 100) : 0;
  const card = "rounded-2xl border border-border bg-surface p-3";

  return (
    <div className="mx-auto w-full max-w-lg px-4 pt-3 pb-10">
      <h1 className="font-heading text-lg font-bold">Suivi de la commande</h1>
      <p className="text-[11px] text-muted-foreground">
        {checkout.reference} · {when(checkout.createdAt)}
      </p>

      <div className={cn(card, "mt-3")}>
        <p className="text-sm font-semibold">
          {checkout.progress.status === "CANCELLED"
            ? "Commande annulée"
            : `${checkout.progress.received}/${checkout.progress.total} article(s) reçu(s)`}
        </p>
        <div
          className="mt-2 h-2 overflow-hidden rounded-full bg-muted/40"
          role="progressbar"
          aria-valuenow={percent}
          aria-valuemin={0}
          aria-valuemax={100}
        >
          <div className="h-full rounded-full bg-primary" style={{ width: `${percent}%` }} />
        </div>
      </div>

      {checkout.qrPayload ? (
        <div className={cn(card, "mt-3 text-center")}>
          <p className="mb-3 text-[11px] text-muted-foreground">
            Un seul QR pour toute la commande. Chaque boutique ou livreur ne valide que ses propres articles.
          </p>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={qrImageUrl(checkout.qrPayload, 220)}
            alt="QR de la commande"
            width={220}
            height={220}
            className="mx-auto rounded-2xl bg-white p-3"
          />
        </div>
      ) : null}

      {checkout.missions.length ? (
        <section className="mt-5">
          <h2 className="mb-2 text-sm font-bold">
            {checkout.missions.length > 1 ? `${checkout.missions.length} missions` : "Mission"}
          </h2>
          <ul className="space-y-2">
            {checkout.missions.map((mission) => (
              <li key={mission.id} className={card}>
                <div className="flex items-start justify-between gap-2">
                  <p className="text-sm font-semibold">
                    {mission.kind === "COLLECT" ? "Collecte" : "Livraison"} · {mission.shops.join(" → ")}
                  </p>
                  <span
                    className={cn(
                      "shrink-0 rounded-lg px-2 py-1 text-[10px] font-bold",
                      mission.status === "COMPLETED"
                        ? "bg-trust/20 text-trust"
                        : mission.status === "INCIDENT"
                          ? "bg-destructive/20 text-destructive"
                          : "bg-primary/15 text-primary",
                    )}
                  >
                    {mission.statusLabel}
                  </span>
                </div>
                <p className="mt-1 text-[11px] text-muted-foreground">{mission.titles.join(", ")}</p>
                <p className="mt-1 text-[11px]">
                  {mission.kind === "COLLECT"
                    ? `${mission.collected}/${mission.parcels} colis pris en boutique · ${mission.delivered}/${mission.parcels} déposé(s)`
                    : `${mission.collected}/${mission.parcels} colis collecté(s) · ${mission.delivered}/${mission.parcels} livré(s)`}
                </p>
                {mission.courier ? (
                  <p className="mt-1 text-[11px]">
                    {[mission.courier.name, mission.courier.company, mission.courier.vehicle].filter(Boolean).join(" · ")}
                    {mission.courier.phone ? (
                      <>
                        {" · "}
                        <a className="font-semibold text-primary" href={`tel:${mission.courier.phone}`}>
                          {mission.courier.phone}
                        </a>
                      </>
                    ) : null}
                  </p>
                ) : null}
                {mission.transferPending ? (
                  <p className="mt-1 text-[11px] text-amber-500">Un colis passe d’un livreur à un autre.</p>
                ) : null}
                {mission.history.length > 1 ? (
                  <p className="mt-1 text-[10px] text-muted-foreground">
                    Livreurs successifs : {mission.history.map((turn) => turn.courier).join(" → ")}
                  </p>
                ) : null}
                <p className="mt-1 flex justify-between gap-2 text-[11px] text-muted-foreground">
                  <span>
                    {mission.reference}
                    {mission.etaAt ? ` · arrivée estimée ${when(mission.etaAt)}` : ""}
                  </span>
                  <span className="font-semibold text-foreground">
                    {formatMoney(mission.feeCents, mission.currency)}
                    {mission.refunded ? " (remboursé)" : ""}
                  </span>
                </p>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {checkout.shipments.length ? (
        <section className="mt-5">
          <h2 className="mb-2 text-sm font-bold">Envois entre villes</h2>
          <ul className="space-y-2">
            {checkout.shipments.map((row) => (
              <li key={row.id} className={card}>
                <p className="text-sm font-semibold">
                  {row.from} → {row.to} · {row.shop}
                </p>
                <p className="mt-0.5 text-[11px] text-primary">{row.statusLabel}</p>
                {row.carrierReference ? (
                  <p className="text-[11px] text-muted-foreground">Référence transporteur : {row.carrierReference}</p>
                ) : null}
                {row.partner ? (
                  <p className="text-[11px] text-muted-foreground">
                    Point de retrait : {[row.partner.name, row.partner.address, row.partner.phone].filter(Boolean).join(" · ")}
                  </p>
                ) : null}
                <ol className="mt-2 space-y-1 border-l border-border pl-3">
                  {row.steps.map((step, index) => (
                    <li key={index} className="text-[11px]">
                      {step.label} <span className="text-muted-foreground">· {when(step.at)}</span>
                    </li>
                  ))}
                </ol>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section className="mt-5">
        <h2 className="mb-2 text-sm font-bold">Articles</h2>
        <ul className="space-y-2">
          {checkout.shops.map((shop) => (
            <li key={shop.id} className={card}>
              <p className="text-sm font-semibold">
                {shop.name}
                {shop.city ? ` · ${shop.city}` : ""}
              </p>
              {shop.code && shop.orders.some((line) => !line.received && !line.shipment) ? (
                <p className="text-[11px] text-muted-foreground select-all">
                  Si sa caméra ne lit pas le QR, dicte : {shop.code}
                </p>
              ) : null}
              <ul className="mt-1">
                {shop.orders.map((line) => (
                  <li key={line.id}>
                    <Link href={`/orders/${line.id}`} className="flex items-center gap-2 py-1.5">
                      <span
                        aria-hidden
                        className="size-11 shrink-0 rounded-xl bg-surface-2 bg-cover bg-center"
                        style={line.image ? { backgroundImage: `url(${line.image})` } : undefined}
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-xs font-semibold">{line.title}</span>
                        <span className="block text-[11px] text-muted-foreground">
                          {line.parcel ? `Colis ${line.parcel} · ` : ""}
                          {lineState(line)}
                          {line.etaAt ? ` · arrivée estimée ${when(line.etaAt)}` : ""}
                        </span>
                      </span>
                      <span className="shrink-0 text-xs font-bold">{formatMoney(line.totalCents, line.currency)}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      </section>

      <dl className={cn(card, "mt-4 space-y-1 text-xs")}>
        <div className="flex justify-between gap-3 text-muted-foreground">
          <dt>Livraison</dt>
          <dd>{money(lines.map((line) => ({ cents: line.shippingCents, currency: line.currency })))}</dd>
        </div>
        {collects.length ? (
          <div className="flex justify-between gap-3 text-muted-foreground">
            <dt>Collecte entre boutiques</dt>
            <dd>{money(collects.map((mission) => ({ cents: mission.feeCents, currency: mission.currency })))}</dd>
          </div>
        ) : null}
        {transport.length ? (
          <div className="flex justify-between gap-3 text-muted-foreground">
            <dt>Transport entre villes</dt>
            <dd>{money(transport)}</dd>
          </div>
        ) : null}
        <div className="flex justify-between gap-3 text-sm font-bold">
          <dt>Total payé</dt>
          <dd>
            {money([
              ...lines.map((line) => ({ cents: line.totalCents, currency: line.currency })),
              ...collects.map((mission) => ({ cents: mission.feeCents, currency: mission.currency })),
              ...transport,
            ])}
          </dd>
        </div>
      </dl>
    </div>
  );
}
