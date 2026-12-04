"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import {
  AlertTriangle,
  Bike,
  CheckCircle2,
  Home,
  Loader2,
  MapPin,
  Navigation,
  Package,
  Phone,
  QrCode,
  Store,
  Undo2,
  Wallet,
} from "lucide-react";
import { toast } from "sonner";
import { authClient } from "@/lib/auth-client";
import { fetchJson } from "@/lib/fetch-json";
import { formatMoney, cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { PageLoader } from "@/components/page-loader";

const CourierLiveMap = dynamic(() => import("@/components/courier-live-map"), {
  ssr: false,
  loading: () => (
    <div className="grid h-[240px] place-items-center rounded-2xl border border-border">
      <Loader2 className="size-6 animate-spin text-primary" />
    </div>
  ),
});

type Stage =
  | "PENDING"
  | "ASSIGNED"
  | "COURIER_ARRIVING_AT_STORE"
  | "PICKED_UP"
  | "IN_TRANSIT"
  | "NEAR_DESTINATION"
  | "ARRIVED"
  | "DELIVERED"
  | "DELIVERY_FAILED"
  | "RETURNED"
  | "CANCELLED";

type Action = "accept" | "arrive_store" | "pickup" | "start" | "arrive" | "deliver" | "fail" | "return";

type Job = {
  id: string;
  status: string;
  stage: Stage;
  stageLabel: string;
  gpsActive: boolean;
  courierAtStoreAt?: string | null;
  shippingCents: number;
  shippingFeeCents: number;
  deliveryAddress: string | null;
  deliveryCommune: string | null;
  deliveryLat: number | null;
  deliveryLng: number | null;
  product: { title: string; images: string[]; currency?: string };
  shop: { name: string; lat?: number | null; lng?: number | null };
  buyer: { name: string; phone: string | null };
};

type Payout = {
  id: string;
  amountCents: number;
  currency: string;
  createdAt: string;
  metadata?: { gross?: number; fee?: number; net?: number; orderId?: string } | null;
};

type Fix = { lat: number; lng: number; accuracy: number | null; at: number };

/** Dernière position GPS si elle a moins d'une minute (le serveur la vérifie). */
function freshPosition(fix: Fix | null): { lat?: number; lng?: number } {
  return fix && Date.now() - fix.at < 60_000 ? { lat: fix.lat, lng: fix.lng } : {};
}

const INCIDENTS: { key: string; label: string }[] = [
  { key: "CUSTOMER_ABSENT", label: "Client absent / injoignable" },
  { key: "WRONG_ADDRESS", label: "Adresse introuvable" },
  { key: "REFUSED", label: "Colis refusé" },
  { key: "PACKAGE_DAMAGED", label: "Colis endommagé" },
  { key: "VEHICLE", label: "Panne de la moto" },
  { key: "SAFETY", label: "Problème de sécurité" },
  { key: "OTHER", label: "Autre" },
];

const IN_PROGRESS: Stage[] = [
  "ASSIGNED",
  "COURIER_ARRIVING_AT_STORE",
  "PICKED_UP",
  "IN_TRANSIT",
  "NEAR_DESTINATION",
  "ARRIVED",
];

const ICONS = {
  accept: CheckCircle2,
  arrive_store: Store,
  pickup: Package,
  start: Bike,
  arrive: Home,
  deliver: QrCode,
  return: Undo2,
} as const;

/** Mêmes actions que l'écran livreur mobile, selon l'étape serveur. */
function primaryActions(job: Job): { action: Exclude<Action, "fail">; label: string }[] {
  switch (job.stage) {
    case "ASSIGNED":
      return [
        { action: "accept", label: "Accepter la course" },
        { action: "pickup", label: "Colis récupéré" },
      ];
    case "COURIER_ARRIVING_AT_STORE":
      return job.courierAtStoreAt
        ? [{ action: "pickup", label: "Colis récupéré" }]
        : [
            { action: "arrive_store", label: "Je suis à la boutique" },
            { action: "pickup", label: "Colis récupéré" },
          ];
    case "PICKED_UP":
      return [{ action: "start", label: "Démarrer le trajet" }];
    case "IN_TRANSIT":
    case "NEAR_DESTINATION":
      return [{ action: "arrive", label: "Je suis chez le client" }];
    case "ARRIVED":
      return [{ action: "deliver", label: "Confirmer la livraison" }];
    case "DELIVERY_FAILED":
      return [{ action: "return", label: "Colis rendu à la boutique" }];
    default:
      return [];
  }
}

function stageTone(stage: Stage) {
  if (stage === "DELIVERY_FAILED" || stage === "CANCELLED") return "bg-red-500/15 text-red-500";
  if (stage === "DELIVERED" || stage === "RETURNED") return "bg-trust/15 text-trust";
  if (stage === "IN_TRANSIT" || stage === "NEAR_DESTINATION" || stage === "ARRIVED")
    return "bg-primary/15 text-primary";
  return "bg-surface-2 text-muted-foreground";
}

export default function CourierPortalPage() {
  const { data: session } = authClient.useSession();
  const [loading, setLoading] = useState(true);
  const [courier, setCourier] = useState<{
    id: string;
    name: string;
    lat: number;
    lng: number;
    lastLat?: number | null;
    lastLng?: number | null;
  } | null>(null);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [payouts, setPayouts] = useState<Payout[]>([]);
  const [wallet, setWallet] = useState<{ currency: string; courierCents: number } | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [gpsState, setGps] = useState<"off" | "on" | "denied">("off");
  const [deliverJob, setDeliverJob] = useState<Job | null>(null);
  const [incidentJob, setIncidentJob] = useState<Job | null>(null);
  const lastFix = useRef<Fix | null>(null);
  const [herePoint, setHerePoint] = useState<{ lat: number; lng: number } | null>(null);

  const load = useCallback(async () => {
    const { res, data } = await fetchJson<{
      courier?: typeof courier;
      jobs?: Job[];
      payouts?: Payout[];
      wallet?: { currency: string; courierCents: number };
    }>("/api/courier/me", { cache: "no-store" });
    if (!res.ok) {
      setCourier(null);
      return;
    }
    setCourier(data?.courier ?? null);
    setJobs(data?.jobs ?? []);
    setPayouts(data?.payouts ?? []);
    setWallet(data?.wallet ?? null);
  }, []);

  useEffect(() => {
    if (!session) {
      setLoading(false);
      return;
    }
    load().finally(() => setLoading(false));
    const t = setInterval(() => {
      if (!document.hidden) void load();
    }, 8000);
    return () => clearInterval(t);
  }, [session, load]);

  // GPS : seulement pendant une course active (étapes décidées par le serveur).
  const gpsNeeded = jobs.some((j) => j.gpsActive);
  const courierId = courier?.id ?? null;
  useEffect(() => {
    if (!courierId || !gpsNeeded || !("geolocation" in navigator)) return;
    const watch = navigator.geolocation.watchPosition(
      (pos) => {
        setGps("on");
        const c = pos.coords;
        const clean = (v: number | null) => (v != null && Number.isFinite(v) && v >= 0 ? v : null);
        lastFix.current = {
          lat: c.latitude,
          lng: c.longitude,
          accuracy: clean(c.accuracy),
          at: pos.timestamp || Date.now(),
        };
        setHerePoint({ lat: c.latitude, lng: c.longitude });
        void fetchJson<{ tracking?: boolean }>(`/api/couriers/${courierId}/location`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            points: [
              {
                lat: c.latitude,
                lng: c.longitude,
                accuracy: clean(c.accuracy),
                speed: clean(c.speed),
                heading: clean(c.heading),
                timestamp: Math.round(pos.timestamp || Date.now()),
              },
            ],
          }),
        }).then(({ data }) => {
          if (data?.tracking === false) void load();
        });
      },
      (err) => {
        if (err.code === err.PERMISSION_DENIED) setGps("denied");
      },
      { enableHighAccuracy: true, maximumAge: 4000, timeout: 20000 },
    );
    return () => navigator.geolocation.clearWatch(watch);
  }, [courierId, gpsNeeded, load]);

  async function run(job: Job, action: Action, extra: Record<string, unknown> = {}) {
    setBusy(`${job.id}:${action}`);
    const fresh = freshPosition(lastFix.current);
    const { res, data } = await fetchJson<{ error?: string }>(`/api/courier/jobs/${job.id}/stage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, ...fresh, ...extra }),
    });
    setBusy(null);
    if (!res.ok) {
      toast.error(data?.error ?? "Action impossible");
      return false;
    }
    await load();
    return true;
  }

  if (!session) {
    return (
      <div className="px-5 py-16 text-center">
        <Link href="/auth/login" className="text-sm text-primary">
          Connectez-vous
        </Link>
      </div>
    );
  }
  if (loading) return <PageLoader />;
  if (!courier) {
    return (
      <p className="px-5 py-16 text-center text-sm text-muted-foreground">
        Aucun compte livreur lié à cet utilisateur.
      </p>
    );
  }

  const gps = "geolocation" in navigator ? gpsState : "unsupported";
  const open = jobs.find((j) => j.id === openId) ?? jobs[0] ?? null;
  const here = herePoint ?? {
    lat: courier.lastLat ?? courier.lat,
    lng: courier.lastLng ?? courier.lng,
  };
  const toStore =
    open && ["ASSIGNED", "COURIER_ARRIVING_AT_STORE"].includes(open.stage) &&
    open.shop.lat != null && open.shop.lng != null;
  const target = open
    ? toStore
      ? { lat: open.shop.lat!, lng: open.shop.lng! }
      : open.deliveryLat != null && open.deliveryLng != null
        ? { lat: open.deliveryLat, lng: open.deliveryLng }
        : null
    : null;

  return (
    <div className="mx-auto max-w-lg px-4 pb-16 pt-2">
      <h1 className="flex items-center gap-2 font-heading text-lg font-bold">
        <Bike className="size-5 text-primary" /> Courses
      </h1>

      {gpsNeeded && gps !== "on" && (
        <div
          role="status"
          className={cn(
            "mt-3 flex items-start gap-2 rounded-2xl border px-3 py-2.5 text-xs",
            gps === "denied" || gps === "unsupported"
              ? "border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-300"
              : "border-border bg-surface-2 text-muted-foreground",
          )}
        >
          <Navigation className="mt-0.5 size-4 shrink-0" />
          {gps === "denied"
            ? "Localisation refusée : autorisez-la dans les réglages du navigateur pour que le client vous suive et pour confirmer l’arrivée."
            : gps === "unsupported"
              ? "Ce navigateur ne fournit pas la position GPS. Utilisez l’app ShipShop."
              : "Recherche du signal GPS… Gardez cette page ouverte pendant la course."}
        </div>
      )}

      <div className="mt-3 rounded-2xl border border-border bg-surface p-4">
        <p className="flex items-center gap-2 text-xs text-muted-foreground">
          <Wallet className="size-3.5" /> Pot courses (retrait 5 %)
        </p>
        <p className="mt-1 font-heading text-2xl font-extrabold text-trust">
          {formatMoney(wallet?.courierCents ?? 0, wallet?.currency)}
        </p>
        <Link href="/wallet" className="mt-2 inline-block text-xs text-primary">
          Retirer
        </Link>
      </div>

      <ul className="mt-5 space-y-3">
        {jobs.map((job) => {
          const net = Math.max(0, job.shippingCents - (job.shippingFeeCents || 50));
          const selected = open?.id === job.id;
          const actions = primaryActions(job);
          return (
            <li
              key={job.id}
              className={cn(
                "rounded-2xl border p-4 transition-colors",
                selected ? "border-primary/50 bg-primary/5" : "border-border bg-surface",
              )}
            >
              <button type="button" className="w-full cursor-pointer text-left" onClick={() => setOpenId(job.id)}>
                <div className="flex items-start justify-between gap-2">
                  <p className="text-sm font-semibold">{job.product.title}</p>
                  <span
                    className={cn(
                      "shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold",
                      stageTone(job.stage),
                    )}
                  >
                    {job.stageLabel}
                  </span>
                </div>
                <p className="text-[11px] text-muted-foreground">
                  {job.shop.name} · client {job.buyer.name}
                </p>
                <p className="mt-1 text-xs">
                  Brut {formatMoney(job.shippingCents)} · Frais 0,50 $US · Net {formatMoney(net)}
                </p>
                {job.deliveryAddress && (
                  <p className="mt-1 flex items-center gap-1 text-[11px] text-muted-foreground">
                    <MapPin className="size-3 shrink-0" />
                    {job.deliveryAddress} {job.deliveryCommune}
                  </p>
                )}
              </button>

              {actions.length > 0 && (
                <div className={cn("mt-3 grid gap-2", actions.length > 1 && "grid-cols-2")}>
                  {actions.map(({ action, label }, i) => {
                    const Icon = ICONS[action];
                    const key = `${job.id}:${action}`;
                    return (
                      <Button
                        key={action}
                        variant={i === actions.length - 1 ? "default" : "outline"}
                        className="h-11 cursor-pointer gap-1.5 transition active:scale-[0.97]"
                        disabled={busy != null}
                        onClick={() => {
                          if (action === "deliver") setDeliverJob(job);
                          else void run(job, action).then((ok) => ok && action === "start" && toast.success("En route"));
                        }}
                      >
                        {busy === key ? <Loader2 className="size-4 animate-spin" /> : <Icon className="size-4" />}
                        {label}
                      </Button>
                    );
                  })}
                </div>
              )}

              <div className="mt-2 flex items-center gap-3 text-xs">
                {job.buyer.phone && IN_PROGRESS.includes(job.stage) && (
                  <a href={`tel:${job.buyer.phone}`} className="inline-flex items-center gap-1 font-semibold text-trust">
                    <Phone className="size-3.5" /> Appeler le client
                  </a>
                )}
                {IN_PROGRESS.includes(job.stage) && (
                  <button
                    type="button"
                    className="ml-auto inline-flex cursor-pointer items-center gap-1 font-semibold text-amber-600 dark:text-amber-400"
                    onClick={() => setIncidentJob(job)}
                  >
                    <AlertTriangle className="size-3.5" /> Signaler un incident
                  </button>
                )}
              </div>
            </li>
          );
        })}
        {jobs.length === 0 && (
          <p className="py-8 text-center text-sm text-muted-foreground">Aucune course en cours</p>
        )}
      </ul>

      {open && target && (
        <div className="mt-4">
          <p className="mb-2 text-xs font-semibold text-muted-foreground">
            {toStore ? `Itinéraire vers ${open.shop.name}` : "Itinéraire vers le client"}
          </p>
          <CourierLiveMap mode="courier" courier={here} destination={target} />
        </div>
      )}

      <h2 className="mt-8 font-heading text-sm font-bold">Budget (une ligne / commande)</h2>
      <ul className="mt-2 space-y-2">
        {payouts.map((p) => (
          <li key={p.id} className="rounded-xl border border-border bg-surface-2 px-3 py-2 text-xs">
            <p className="font-semibold">{formatMoney(p.metadata?.net ?? p.amountCents, p.currency)}</p>
            <p className="text-muted-foreground">
              Brut {formatMoney(p.metadata?.gross ?? 0, p.currency)} · Frais{" "}
              {formatMoney(p.metadata?.fee ?? 50, p.currency)} ·{" "}
              {new Date(p.createdAt).toLocaleString("fr-FR")}
            </p>
          </li>
        ))}
      </ul>

      <DeliverDialog
        job={deliverJob}
        onClose={() => setDeliverJob(null)}
        onConfirmed={async (job) => {
          const ok = await run(job, "deliver");
          if (ok) {
            toast.success("Livraison confirmée");
            setDeliverJob(null);
          }
        }}
      />
      <IncidentDialog
        key={incidentJob?.id ?? "incident"}
        job={incidentJob}
        onClose={() => setIncidentJob(null)}
        onSubmit={async (job, type, note, stop) => {
          if (stop) {
            const ok = await run(job, "fail", { incidentType: type, note: note || null });
            if (ok) setIncidentJob(null);
            return;
          }
          const { res, data } = await fetchJson<{ error?: string }>(
            `/api/courier/jobs/${job.id}/incident`,
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ type, note: note || null }),
            },
          );
          if (!res.ok) {
            toast.error(data?.error ?? "Signalement impossible");
            return;
          }
          toast.success("Incident signalé");
          setIncidentJob(null);
        }}
      />
    </div>
  );
}

function DeliverDialog({
  job,
  onClose,
  onConfirmed,
}: {
  job: Job | null;
  onClose: () => void;
  onConfirmed: (job: Job) => Promise<void>;
}) {
  const [code, setCode] = useState("");
  const [sending, setSending] = useState(false);

  async function submit() {
    if (!job) return;
    const raw = code.trim();
    if (!raw) {
      toast.error("Saisissez le code affiché sous le QR du client");
      return;
    }
    setSending(true);
    const { res, data } = await fetchJson<{ error?: string }>("/api/orders/confirm-handover", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(raw.startsWith("{") ? { qrPayload: raw } : { orderId: job.id, code: raw }),
    });
    // 409 = déjà scanné : on continue vers la confirmation.
    if (!res.ok && res.status !== 409) {
      setSending(false);
      toast.error(data?.error ?? "Code non reconnu");
      return;
    }
    await onConfirmed(job);
    setSending(false);
    setCode("");
  }

  return (
    <Dialog open={job != null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Remettre le colis</DialogTitle>
          <DialogDescription>
            Demandez au client d’ouvrir sa commande et saisissez le code affiché sous son QR.
          </DialogDescription>
        </DialogHeader>
        <Input
          value={code}
          onChange={(e) => setCode(e.target.value.toUpperCase())}
          placeholder="Code de remise"
          autoCapitalize="characters"
          autoComplete="off"
          className="h-12 text-center font-mono text-lg tracking-[0.3em]"
          onKeyDown={(e) => e.key === "Enter" && void submit()}
        />
        <Button className="h-11 w-full cursor-pointer" disabled={sending} onClick={() => void submit()}>
          {sending ? <Loader2 className="size-4 animate-spin" /> : "Valider la remise"}
        </Button>
      </DialogContent>
    </Dialog>
  );
}

function IncidentDialog({
  job,
  onClose,
  onSubmit,
}: {
  job: Job | null;
  onClose: () => void;
  onSubmit: (job: Job, type: string, note: string, stop: boolean) => Promise<void>;
}) {
  const [type, setType] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [stop, setStop] = useState(false);
  const [sending, setSending] = useState(false);

  return (
    <Dialog open={job != null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Signaler un incident</DialogTitle>
          <DialogDescription>La boutique et le client sont prévenus.</DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap gap-2">
          {INCIDENTS.map((item) => (
            <button
              key={item.key}
              type="button"
              onClick={() => setType(item.key)}
              aria-pressed={type === item.key}
              className={cn(
                "cursor-pointer rounded-full border px-3 py-1.5 text-xs font-semibold transition",
                type === item.key
                  ? "border-primary bg-primary/15 text-primary"
                  : "border-border text-muted-foreground hover:bg-surface-2",
              )}
            >
              {item.label}
            </button>
          ))}
        </div>
        <Textarea
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="Détails (facultatif)"
          maxLength={1000}
          rows={3}
        />
        <label className="flex cursor-pointer items-start gap-2 text-xs">
          <input
            type="checkbox"
            checked={stop}
            onChange={(e) => setStop(e.target.checked)}
            className="mt-0.5 size-4 accent-red-500"
          />
          <span>
            <span className="font-semibold">Arrêter la livraison</span>
            <span className="block text-muted-foreground">
              La course passe en « échec » ; vous rapporterez ensuite le colis à la boutique.
            </span>
          </span>
        </label>
        <Button
          className={cn("h-11 w-full cursor-pointer", stop && "bg-red-600 hover:bg-red-600/90")}
          disabled={!type || sending || !job}
          onClick={async () => {
            if (!job || !type) return;
            setSending(true);
            await onSubmit(job, type, note.trim(), stop);
            setSending(false);
          }}
        >
          {sending ? <Loader2 className="size-4 animate-spin" /> : stop ? "Arrêter et signaler" : "Signaler"}
        </Button>
      </DialogContent>
    </Dialog>
  );
}
