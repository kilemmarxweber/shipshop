"use client";

import {
  clearPaymentIdempotencyKey,
  paymentIdempotencyKey,
} from "@/lib/payments/idempotency-client";
import Link from "next/link";
import {
  BarChart3,
  Check,
  Clock3,
  Eye,
  Loader2,
  MapPin,
  MousePointerClick,
  Wallet,
  Zap,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { fetchJson } from "@/lib/fetch-json";
import {
  BOOST_POPULAR_DAYS,
  boostPackLabel,
  type BoostDays,
} from "@/lib/shop-boost";
import { cn, formatMoney } from "@/lib/utils";

/* ------------------------------------------------------------------ */

export type ShipBoostInfo = {
  currency: string;
  /** null = solde non visible (membre d'équipe, pas propriétaire). */
  walletCents: number | null;
  packs: Array<{ days: BoostDays; priceCents: number }>;
  active: Array<{
    id: string;
    zoneLabel: string;
    startsAt: string;
    endsAt: string;
    days: number;
    impressions: number;
    clicks: number;
    source: string;
  }>;
  lifetime: { boosts: number; impressions: number; clicks: number };
};

export type ShipBoostZonePayload = {
  country: string;
  city: string;
  commune: string;
  quartier: string;
  avenue: string;
};

export function useShipBoostInfo(productId: string, enabled: boolean) {
  const [info, setInfo] = useState<ShipBoostInfo | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [version, setVersion] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    void fetchJson<ShipBoostInfo>(`/api/products/${productId}/boost`).then(
      ({ res, data }) => {
        if (!alive) return;
        if (res.ok && data) setInfo(data);
        setLoaded(true);
      },
    );
    return () => {
      alive = false;
    };
  }, [enabled, productId, version]);
  const reload = useCallback(() => setVersion((v) => v + 1), []);
  return { info, loading: enabled && !loaded, reload };
}

/** Même libellé que le serveur (`boostZoneLabel`) : ville · commune · … */
function serverZoneLabel(zone: ShipBoostZonePayload) {
  const parts = [zone.city, zone.commune, zone.quartier, zone.avenue]
    .map((v) => v.trim())
    .filter(Boolean);
  return parts.length ? parts.join(" · ") : "Toutes zones";
}

function remaining(endsAt: string, now: number) {
  const ms = new Date(endsAt).getTime() - now;
  if (ms <= 0) return "terminé";
  const h = Math.floor(ms / 3_600_000);
  const d = Math.floor(h / 24);
  if (d >= 1) return `${d} j ${h % 24} h`;
  const m = Math.floor((ms % 3_600_000) / 60_000);
  return h >= 1 ? `${h} h ${m} min` : `${m} min`;
}

const dateFmt = new Intl.DateTimeFormat("fr-FR", {
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
});

function compact(n: number) {
  return new Intl.NumberFormat("fr-FR", { notation: "compact" }).format(n);
}

/* ---------------- Statut + statistiques ---------------- */

export function ShipBoostStatus({
  info,
  loading,
}: {
  info: ShipBoostInfo | null;
  loading: boolean;
}) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(t);
  }, []);

  if (loading && !info) {
    return <div className="h-24 animate-pulse rounded-2xl bg-surface-2" />;
  }
  if (!info) return null;

  const active = info.active;
  const views = active.reduce((sum, b) => sum + b.impressions, 0);
  const clicks = active.reduce((sum, b) => sum + b.clicks, 0);
  const ctr = views > 0 ? (clicks / views) * 100 : 0;
  const lastEnd = active.reduce(
    (max, b) => Math.max(max, new Date(b.endsAt).getTime()),
    0,
  );

  if (active.length === 0) {
    return (
      <div className="rounded-2xl border border-border bg-gradient-to-br from-amber-400/10 via-transparent to-primary/5 p-3">
        <div className="flex items-start gap-2.5">
          <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-amber-400 text-black">
            <Zap className="size-4 fill-black" />
          </span>
          <div className="min-w-0">
            <p className="text-sm font-extrabold">Mets ce produit en avant</p>
            <p className="mt-0.5 text-[11px] leading-snug text-muted-foreground">
              Il apparaît dans le fil « Pour toi » des acheteurs de tes zones, avec le
              badge <b className="text-foreground">Sponsorisé</b> — même s’il est ancien.
              Tu suis ses vues et ses clics ici.
            </p>
            {info.lifetime.boosts > 0 ? (
              <p className="mt-1.5 text-[10px] font-semibold text-muted-foreground">
                Boosts passés : {compact(info.lifetime.impressions)} vues ·{" "}
                {compact(info.lifetime.clicks)} clics
              </p>
            ) : null}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="overflow-hidden rounded-2xl border border-amber-400/40 bg-gradient-to-br from-amber-400/15 via-amber-400/5 to-transparent">
      <div className="flex items-center gap-2.5 px-3 pt-3">
        <span className="relative grid size-9 shrink-0 place-items-center rounded-xl bg-amber-400 text-black">
          <Zap className="size-4 fill-black" />
          <span className="absolute -right-0.5 -top-0.5 size-2.5 animate-pulse rounded-full border-2 border-background bg-emerald-500" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-extrabold">ShopBoost actif</p>
          <p className="flex items-center gap-1 text-[11px] text-muted-foreground">
            <Clock3 className="size-3" />
            Reste {remaining(new Date(lastEnd).toISOString(), now)} · jusqu’au{" "}
            {dateFmt.format(new Date(lastEnd))}
          </p>
        </div>
      </div>

      <div className="grid grid-cols-3 gap-1.5 px-3 pt-3">
        <Stat icon={<Eye className="size-3.5" />} label="Vues" value={compact(views)} />
        <Stat
          icon={<MousePointerClick className="size-3.5" />}
          label="Clics"
          value={compact(clicks)}
        />
        <Stat
          icon={<BarChart3 className="size-3.5" />}
          label="Taux de clic"
          value={views > 0 ? `${ctr.toFixed(ctr < 10 ? 1 : 0)} %` : "—"}
        />
      </div>

      <ul className="mt-2.5 divide-y divide-border/60 border-t border-border/60">
        {active.map((b) => (
          <li key={b.id} className="flex items-center gap-2 px-3 py-2 text-[11px]">
            <MapPin className="size-3.5 shrink-0 text-amber-500" />
            <span className="min-w-0 flex-1 truncate font-semibold">
              {b.zoneLabel}
              {b.source !== "PAID" ? (
                <span className="ml-1.5 rounded bg-emerald-500/15 px-1 py-px text-[9px] font-bold text-emerald-600">
                  OFFERT
                </span>
              ) : null}
            </span>
            <span className="shrink-0 tabular-nums text-muted-foreground">
              {compact(b.impressions)} vues · {remaining(b.endsAt, now)}
            </span>
          </li>
        ))}
      </ul>
      {views === 0 ? (
        <p className="border-t border-border/60 px-3 py-2 text-[10px] text-muted-foreground">
          Les premières vues arrivent dès que des acheteurs de ta zone ouvrent le fil.
        </p>
      ) : null}
    </div>
  );
}

function Stat({
  icon,
  label,
  value,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
}) {
  return (
    <div className="rounded-xl bg-background/70 px-2 py-1.5 ring-1 ring-border/70">
      <p className="flex items-center gap-1 text-[10px] font-semibold text-muted-foreground">
        {icon}
        {label}
      </p>
      <p className="text-base font-extrabold tabular-nums">{value}</p>
    </div>
  );
}

/* ---------------- Choix du pack + paiement ---------------- */

export function ShipBoostCheckout({
  productId,
  productTitle,
  info,
  zones,
  disabled,
  onBoosted,
}: {
  productId: string;
  productTitle?: string;
  info: ShipBoostInfo | null;
  zones: ShipBoostZonePayload[];
  disabled?: boolean;
  onBoosted: () => void;
}) {
  const [days, setDays] = useState<BoostDays>(BOOST_POPULAR_DAYS);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [paying, setPaying] = useState(false);

  const currency = info?.currency ?? "USD";
  const packs = info?.packs ?? [];
  const pack = packs.find((p) => p.days === days) ?? packs[0];
  const dayPrice = packs.find((p) => p.days === 1)?.priceCents ?? 0;
  const zoneCount = Math.max(1, zones.length);
  const total = (pack?.priceCents ?? 0) * zoneCount;
  const wallet = info?.walletCents ?? null;
  const short = wallet !== null && wallet < total;
  const zoneLabels = zones.length ? zones.map(serverZoneLabel) : ["Toutes zones"];
  const activeZones = useMemo(
    () => new Set((info?.active ?? []).map((b) => b.zoneLabel.toLowerCase())),
    [info?.active],
  );
  const extendedCount = zoneLabels.filter((z) => activeZones.has(z.toLowerCase())).length;
  const [openedAt, setOpenedAt] = useState(0);
  const endsPreview = new Date(openedAt + (pack?.days ?? 0) * 86_400_000);

  async function pay() {
    if (!pack) return;
    setPaying(true);
    const intent = `boost.${productId}.${pack.days}.${total}.${zoneLabels.join(",")}`;
    const { res, data } = await fetchJson<{
      error?: string;
      extended?: number;
      created?: number;
    }>(`/api/products/${productId}/boost`, {
      method: "POST",
      pin: { title: "Lancer ShopBoost", amounts: [{ currency, cents: total }] },
      headers: {
        "Content-Type": "application/json",
        "Idempotency-Key": paymentIdempotencyKey(intent),
      },
      body: JSON.stringify({ days: pack.days, zones, expectedTotalCents: total }),
    });
    setPaying(false);
    if (!res.ok) {
      toast.error(data?.error ?? "Boost impossible");
      if (res.status === 409) onBoosted();
      return;
    }
    clearPaymentIdempotencyKey(intent);
    setConfirmOpen(false);
    const ext = data?.extended ?? 0;
    const created = data?.created ?? 0;
    toast.success(
      ext && created
        ? `ShopBoost : ${created} zone(s) lancée(s), ${ext} prolongée(s)`
        : ext
          ? `ShopBoost prolongé de ${boostPackLabel(pack.days)}`
          : `ShopBoost lancé pour ${boostPackLabel(pack.days)} ⚡`,
    );
    onBoosted();
  }

  if (!info) return null;

  return (
    <div className="space-y-2.5">
      <p className="text-[11px] font-semibold">Durée</p>
      <div className="grid grid-cols-3 gap-1.5">
        {packs.map((p) => {
          const selected = p.days === days;
          const perDay = p.priceCents / p.days;
          const saving = dayPrice > 0 ? Math.round((1 - perDay / dayPrice) * 100) : 0;
          return (
            <button
              key={p.days}
              type="button"
              disabled={disabled || paying}
              onClick={() => setDays(p.days)}
              className={cn(
                "relative flex flex-col items-start rounded-xl border px-2.5 pb-2 pt-2.5 text-left transition active:scale-[0.98] disabled:opacity-50",
                selected
                  ? "border-amber-400 bg-amber-400/10 ring-2 ring-amber-400/40"
                  : "border-border bg-surface-2 hover:border-amber-400/50",
              )}
            >
              {p.days === BOOST_POPULAR_DAYS ? (
                <span className="absolute -top-2 right-1.5 rounded-full bg-amber-400 px-1.5 py-px text-[9px] font-extrabold text-black">
                  POPULAIRE
                </span>
              ) : null}
              <span className="text-[12px] font-extrabold">{boostPackLabel(p.days)}</span>
              <span className="mt-0.5 text-[11px] font-bold tabular-nums">
                {formatMoney(p.priceCents, currency)}
              </span>
              <span className="text-[9px] text-muted-foreground">
                {saving > 0 ? `−${saving} % / jour` : "par zone"}
              </span>
              {selected ? (
                <Check className="absolute bottom-1.5 right-1.5 size-3.5 text-amber-500" />
              ) : null}
            </button>
          );
        })}
      </div>

      <div className="rounded-xl border border-border bg-surface-2 p-2.5 text-[11px]">
        <div className="flex items-center justify-between gap-2">
          <span className="text-muted-foreground">
            {boostPackLabel(pack?.days ?? days)} ×{" "}
            {zones.length ? `${zones.length} zone(s)` : "toutes zones"}
          </span>
          <span className="text-sm font-extrabold tabular-nums">
            {formatMoney(total, currency)}
          </span>
        </div>
        {wallet !== null ? (
          <p
            className={cn(
              "mt-1 flex items-center gap-1",
              short ? "font-semibold text-destructive" : "text-muted-foreground",
            )}
          >
            <Wallet className="size-3" />
            Solde : {formatMoney(wallet, currency)}
            {short ? (
              <>
                {" "}
                · insuffisant —{" "}
                <Link href="/wallet" className="underline">
                  recharger
                </Link>
              </>
            ) : null}
          </p>
        ) : null}
        {extendedCount > 0 ? (
          <p className="mt-1 text-amber-600">
            {extendedCount} zone(s) déjà boostée(s) : la durée sera ajoutée, pas doublée.
          </p>
        ) : null}
      </div>

      <Button
        type="button"
        disabled={disabled || paying || !pack || short}
        onClick={() => {
          setOpenedAt(Date.now());
          setConfirmOpen(true);
        }}
        className="h-11 w-full gap-2 bg-amber-400 font-extrabold text-black hover:bg-amber-300"
      >
        <Zap className="size-4 fill-black" />
        Booster pour {formatMoney(total, currency)}
      </Button>

      <Dialog open={confirmOpen} onOpenChange={(open) => !paying && setConfirmOpen(open)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Zap className="size-5 fill-amber-400 text-amber-400" />
              Confirmer le ShopBoost
            </DialogTitle>
            <DialogDescription>
              {productTitle ? `« ${productTitle} » ` : "Ce produit "}sera mis en avant
              dans le fil « Pour toi » avec le badge Sponsorisé.
            </DialogDescription>
          </DialogHeader>

          <dl className="space-y-2 rounded-xl border border-border bg-surface-2 p-3 text-[12px]">
            <Row label="Durée" value={boostPackLabel(pack?.days ?? days)} />
            <Row label="Fin estimée" value={dateFmt.format(endsPreview)} />
            <div>
              <dt className="text-muted-foreground">Zones</dt>
              <dd className="mt-1 flex flex-wrap gap-1">
                {zoneLabels.map((z) => (
                  <span
                    key={z}
                    className={cn(
                      "rounded-full px-2 py-0.5 text-[10px] font-semibold",
                      activeZones.has(z.toLowerCase())
                        ? "bg-amber-400/20 text-amber-700"
                        : "bg-background ring-1 ring-border",
                    )}
                  >
                    {z}
                    {activeZones.has(z.toLowerCase()) ? " · prolongée" : ""}
                  </span>
                ))}
              </dd>
            </div>
            <div className="border-t border-border pt-2">
              <Row
                label={`${formatMoney(pack?.priceCents ?? 0, currency)} × ${zoneCount}`}
                value={formatMoney(total, currency)}
                strong
              />
              {wallet !== null ? (
                <Row
                  label="Solde après paiement"
                  value={formatMoney(Math.max(0, wallet - total), currency)}
                />
              ) : null}
            </div>
          </dl>

          <div className="grid grid-cols-2 gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={paying}
              onClick={() => setConfirmOpen(false)}
            >
              Annuler
            </Button>
            <Button
              type="button"
              disabled={paying}
              onClick={() => void pay()}
              className="gap-1.5 bg-amber-400 font-extrabold text-black hover:bg-amber-300"
            >
              {paying ? <Loader2 className="size-4 animate-spin" /> : null}
              Payer {formatMoney(total, currency)}
            </Button>
          </div>
          <p className="text-center text-[10px] text-muted-foreground">
            Montant débité immédiatement de ton portefeuille Kuetu Shop.
          </p>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function Row({
  label,
  value,
  strong,
}: {
  label: string;
  value: string;
  strong?: boolean;
}) {
  return (
    <div className="flex items-center justify-between gap-2">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className={cn("tabular-nums", strong ? "text-sm font-extrabold" : "font-semibold")}>
        {value}
      </dd>
    </div>
  );
}
