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
  MessagesSquare,
  Navigation,
  Package,
  Phone,
  QrCode,
  ScanLine,
  Store,
  Undo2,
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
import {
  CollectCard,
  MissionCard,
  RunCard,
  TransferCard,
  type CourierCollect,
  type CourierMission,
  type CourierRun,
  type CourierTransfer, OfferCard, type CourierOffer } from "@/components/courier/missions";
import { ParcelScan } from "@/components/courier/parcel-scan";
import { DateFilter } from "@/components/deliveries/date-filter";
import {
  DeliveryList,
  formatDayTime,
  type DeliveryState,
} from "@/components/deliveries/delivery-list";
import { WorkTabs } from "@/components/deliveries/tabs";
import { PageLoader } from "@/components/page-loader";
import { PhotoInput } from "@/components/photo-input";
import { Badge, EmptyState, ErrorState, Hero } from "@/components/shop-users/ui";
import { QrScanCamera } from "@/components/qr-scan-camera";
import { readHandoverProof } from "@/lib/handover-client";
import { ALL_DAYS, dayFilterText, inDayRange, type DayFilter } from "@/lib/day-filter";
import { plural } from "@/lib/shop-users-client";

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
  returnDeclaredAt?: string | null;
  /** La boutique accepte que le colis revienne. */
  returnAuthorized?: boolean;
  createdAt: string;
  quantity: number;
  /** Ce que touche le livreur, part Kwetu Shop déduite. */
  gainCents: number;
  currency: string;
  deliveryAddress: string | null;
  deliveryCommune: string | null;
  deliveryLat: number | null;
  deliveryLng: number | null;
  product: { title: string; images: string[] };
  /** Où prendre le colis : la boutique, ou un partenaire (`partner`) si le colis vient d'une autre ville. */
  shop: {
    name: string;
    lat?: number | null;
    lng?: number | null;
    phone?: string | null;
    address?: string | null;
    partner?: boolean;
  };
  buyer: { name: string; phone: string | null };
  /** Étiquette créée par la boutique : le retrait passe alors par son scan. */
  parcel?: { ready: boolean; scannedAt: string | null } | null;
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
  { key: "MISSING_PARCEL", label: "Colis manquant" },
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
  const pickup = job.parcel ? "Scanner le colis" : "Colis récupéré";
  const place = job.shop.partner ? "au point de retrait" : "à la boutique";
  switch (job.stage) {
    case "ASSIGNED":
      return [
        { action: "accept", label: "Accepter la course" },
        { action: "pickup", label: pickup },
      ];
    case "COURIER_ARRIVING_AT_STORE":
      return job.courierAtStoreAt
        ? [{ action: "pickup", label: pickup }]
        : [
            { action: "arrive_store", label: `Je suis ${place}` },
            { action: "pickup", label: pickup },
          ];
    case "PICKED_UP":
      return [{ action: "start", label: "Démarrer le trajet" }];
    case "IN_TRANSIT":
    case "NEAR_DESTINATION":
      return [{ action: "arrive", label: "Je suis chez le client" }];
    case "ARRIVED":
      return [{ action: "deliver", label: "Confirmer la livraison" }];
    case "DELIVERY_FAILED":
      // Demandé : la suite appartient à celui qui reprend le colis.
      return job.returnDeclaredAt ? [] : [{ action: "return", label: `Demander le retour ${place}` }];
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

/**
 * Espace livreur : courses en cours et livrées, filtrées par date, et gains.
 * C'est aussi le profil d'un compte livreur.
 */
export function CourierSpace() {
  const { data: session } = authClient.useSession();
  const [tab, setTab] = useState<DeliveryState>("ongoing");
  const [day, setDay] = useState<DayFilter>(ALL_DAYS);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [courier, setCourier] = useState<{
    id: string;
    name: string;
    lat: number;
    lng: number;
    lastLat?: number | null;
    lastLng?: number | null;
    available: boolean;
    zone: string | null;
    partner: string | null;
    /** Courses payées à sa société : aucun gain à montrer. */
    paidToCompany?: boolean;
  } | null>(null);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [assigned, setAssigned] = useState<{
    missions: CourierMission[];
    offers: CourierOffer[];
    collects: CourierCollect[];
    runs: CourierRun[];
    transfers: CourierTransfer[];
  }>({ missions: [], offers: [], collects: [], runs: [], transfers: [] });
  const [wallet, setWallet] = useState<{ currency: string; courierCents: number } | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [gpsState, setGps] = useState<"off" | "on" | "denied">("off");
  const [scanOpen, setScanOpen] = useState(false);
  const [deliverJob, setDeliverJob] = useState<Job | null>(null);
  const [incidentJob, setIncidentJob] = useState<Job | null>(null);
  const lastFix = useRef<Fix | null>(null);
  const [herePoint, setHerePoint] = useState<{ lat: number; lng: number } | null>(null);

  const load = useCallback(async () => {
    const { res, data } = await fetchJson<{
      courier?: typeof courier;
      jobs?: Job[];
      missions?: CourierMission[];
      offers?: CourierOffer[];
      collects?: CourierCollect[];
      runs?: CourierRun[];
      transfers?: CourierTransfer[];
      wallet?: { currency: string; courierCents: number };
    }>("/api/courier/me", { cache: "no-store" });
    if (!res.ok) {
      // Coupure réseau : les courses déjà affichées restent à l'écran.
      if (res.status === 404 || res.status === 401) setCourier(null);
      setError(res.status === 404 ? null : "Pas de connexion. Réessaie dans un instant.");
      return;
    }
    setError(null);
    setCourier(data?.courier ?? null);
    setJobs(data?.jobs ?? []);
    setAssigned({ missions: data?.missions ?? [], offers: data?.offers ?? [], collects: data?.collects ?? [], runs: data?.runs ?? [], transfers: data?.transfers ?? [] });
    setWallet(data?.wallet ?? null);
  }, []);

  useEffect(() => {
    if (!session) return;
    const first = setTimeout(() => void load().finally(() => setLoading(false)), 0);
    const t = setInterval(() => {
      if (!document.hidden) void load();
    }, 8000);
    return () => {
      clearTimeout(first);
      clearInterval(t);
    };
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
    const { res, data } = await fetchJson<{ error?: string; code?: string }>(`/api/courier/jobs/${job.id}/stage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, ...fresh, ...extra }),
    });
    setBusy(null);
    if (!res.ok) {
      // Étiquette créée entre-temps par la boutique : retrait par scan.
      if (data?.code === "PARCEL_SCAN_REQUIRED") {
        void load();
        setScanOpen(true);
        return false;
      }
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
    return error ? (
      <ErrorState message={error} onRetry={() => void load()} />
    ) : (
      <EmptyState
        icon={Bike}
        title="Pas de compte livreur"
        body="Cet espace est réservé aux livreurs ajoutés par un partenaire de livraison."
      />
    );
  }

  const gps = "geolocation" in navigator ? gpsState : "unsupported";
  const shown = jobs.filter((j) => inDayRange(j.createdAt, day));
  const hidden = jobs.length - shown.length;
  const open = shown.find((j) => j.id === openId) ?? shown[0] ?? null;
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
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-3 px-4 pt-1.5 pb-16">
      <Hero
        name={courier.name}
        image={session.user.image ?? null}
        line={[courier.partner, courier.zone].filter(Boolean).join(" · ") || "Livreur"}
        badges={
          courier.available ? (
            <Badge tone="green" label="Disponible" />
          ) : (
            <Badge tone="orange" label="En pause : pas de nouvelle course" />
          )
        }
      />

      {/* Payé par sa société : le bloc ne reste que pour d'anciens gains à retirer. */}
      {courier.paidToCompany && !wallet?.courierCents ? null : (
        <div className="flex items-center gap-3 rounded-2xl border border-[rgba(127,127,140,0.22)] bg-card p-4">
          <div className="min-w-0 flex-1">
            <p className="text-[13px] font-bold text-muted-foreground">Mes gains</p>
            <p className="font-heading text-2xl font-extrabold text-trust tabular-nums">
              {formatMoney(wallet?.courierCents ?? 0, wallet?.currency)}
            </p>
          </div>
          <Link
            href="/wallet"
            aria-label="Retirer mes gains"
            className="inline-flex min-h-11 items-center rounded-[14px] bg-primary px-[18px] text-sm font-extrabold text-primary-foreground no-underline hover:opacity-90"
          >
            Retirer
          </Link>
        </div>
      )}

      <button
        type="button"
        onClick={() => setScanOpen(true)}
        className="ss-press flex min-h-12 cursor-pointer items-center justify-center gap-2 rounded-[14px] bg-[#00C853] px-3.5 text-[15px] font-extrabold text-[#04281c] outline-none hover:opacity-90 focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        <ScanLine aria-hidden className="size-5" />
        Scanner un colis
      </button>

      {assigned.transfers.map((transfer) => (
        <TransferCard key={transfer.orderId} transfer={transfer} onScan={() => setScanOpen(true)} />
      ))}
      {assigned.collects.map((collect) => (
        <CollectCard
          key={collect.id}
          collect={collect}
          paidToCompany={Boolean(courier.paidToCompany)}
          onScan={() => setScanOpen(true)}
          onDone={() => void load()}
        />
      ))}
      {assigned.runs.map((run) => (
        <RunCard key={run.id} run={run} paidToCompany={Boolean(courier.paidToCompany)} onDone={() => void load()} />
      ))}
      {assigned.offers.map((offer) => (
        <OfferCard key={offer.id} offer={offer} paidToCompany={Boolean(courier.paidToCompany)} onDone={() => void load()} />
      ))}
      {/* Une course seule et déjà acceptée n'a rien à ajouter à sa carte. */}
      {assigned.missions
        .filter((mission) => mission.canAccept || mission.canCede || mission.offered || mission.jobIds.length > 1)
        .map((mission) => (
          <MissionCard key={mission.id} mission={mission} onDone={() => void load()} />
        ))}

      <WorkTabs
        label="Mes courses"
        options={[
          { key: "ongoing", label: jobs.length ? `En cours (${jobs.length})` : "En cours" },
          { key: "delivered", label: "Livrées" },
        ]}
        value={tab}
        onChange={setTab}
      />
      <DateFilter value={day} onChange={setDay} />

      {tab === "delivered" ? <DeliveryList scope={{}} state="delivered" filter={day} /> : null}

      {tab === "ongoing" && gpsNeeded && gps !== "on" && (
        <div
          role="status"
          className={cn(
            "flex items-start gap-2 rounded-2xl border px-3 py-2.5 text-xs",
            gps === "denied" || gps === "unsupported"
              ? "border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-300"
              : "border-border bg-surface-2 text-muted-foreground",
          )}
        >
          <Navigation className="mt-0.5 size-4 shrink-0" />
          {gps === "denied"
            ? "Localisation refusée : autorisez-la dans les réglages du navigateur pour que le client vous suive et pour confirmer l’arrivée."
            : gps === "unsupported"
              ? "Ce navigateur ne fournit pas la position GPS. Utilisez l’app Kwetu Shop."
              : "Recherche du signal GPS… Gardez cette page ouverte pendant la course."}
        </div>
      )}

      {tab === "ongoing" && hidden > 0 ? (
        <button
          type="button"
          onClick={() => setDay(ALL_DAYS)}
          className="flex min-h-11 cursor-pointer items-center gap-2.5 rounded-[14px] bg-primary/12 px-3.5 py-2 text-left text-[13px] leading-[18px] font-semibold outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          <span className="min-w-0 flex-1">
            {plural(hidden, "course en cours", "courses en cours")} à une autre date
          </span>
          <span className="font-extrabold text-primary">Tout voir</span>
        </button>
      ) : null}

      <ul className={cn("space-y-3", tab !== "ongoing" && "hidden")}>
        {shown.map((job) => {
          const selected = open?.id === job.id;
          const actions = primaryActions(job);
          return (
            <li
              key={job.id}
              className={cn(
                "rounded-2xl border p-4 transition-colors",
                selected ? "border-trust/50 bg-card" : "border-[rgba(127,127,140,0.22)] bg-card",
              )}
            >
              <button type="button" className="w-full cursor-pointer text-left" onClick={() => setOpenId(job.id)}>
                <div className="flex items-start justify-between gap-2">
                  <p className="line-clamp-2 text-[15px] leading-5 font-extrabold break-words">
                    {job.product.title}
                    {job.quantity > 1 ? ` × ${job.quantity}` : ""}
                  </p>
                  <span
                    className={cn(
                      "shrink-0 rounded-full px-2 py-0.5 text-[11px] font-bold",
                      stageTone(job.stage),
                    )}
                  >
                    {job.stageLabel}
                  </span>
                </div>
                <p className="mt-1 text-[13px] leading-[18px] text-muted-foreground">
                  {job.shop.name} · client {job.buyer.name}
                </p>
                {job.shop.partner && job.shop.address ? (
                  <p className="mt-1 flex items-start gap-1 text-[13px] leading-[18px] text-muted-foreground">
                    <Store aria-hidden className="mt-0.5 size-3.5 shrink-0" /> À prendre : {job.shop.address}
                  </p>
                ) : null}
                {job.parcel && !job.parcel.scannedAt ? (
                  <p
                    className={cn(
                      "mt-1.5 w-fit rounded-full px-2.5 py-1 text-xs font-bold",
                      job.parcel.ready
                        ? "bg-[#00C853] text-[#04281c]"
                        : "bg-amber-500/15 text-amber-600 dark:text-amber-400",
                    )}
                  >
                    {job.parcel.ready ? "Colis prêt à la boutique" : "La boutique prépare le colis"}
                  </p>
                ) : null}
                {job.deliveryAddress && (
                  <p className="mt-1 flex items-start gap-1 text-[13px] leading-[18px] text-muted-foreground">
                    <MapPin aria-hidden className="mt-0.5 size-3.5 shrink-0" />
                    {[job.deliveryAddress, job.deliveryCommune].filter(Boolean).join(" · ")}
                  </p>
                )}
                <span className="mt-1.5 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[13px] text-muted-foreground">
                    Commandée le {formatDayTime(job.createdAt)}
                  </span>
                  {!courier.paidToCompany && (
                    <span className="text-[15px] font-extrabold text-trust tabular-nums">
                      Gain {formatMoney(job.gainCents, job.currency)}
                    </span>
                  )}
                </span>
              </button>

              {job.stage === "DELIVERY_FAILED" && job.returnDeclaredAt ? (
                <p role="status" className="mt-2 text-xs font-bold text-amber-600 dark:text-amber-400">
                  {job.returnAuthorized
                    ? `Retour autorisé : rapportez le colis ${job.shop.partner ? "au point de retrait" : "à la boutique"}. Il reste sous votre responsabilité jusqu’à la confirmation de sa réception.`
                    : `Retour demandé : gardez le colis en attendant l’accord ${job.shop.partner ? "du point de retrait" : "de la boutique"}.`}
                </p>
              ) : null}

              {actions.length > 0 && (
                <div className="mt-3 flex flex-wrap gap-2 *:flex-auto">
                  {actions.map(({ action, label }, i) => {
                    const scan = action === "pickup" && Boolean(job.parcel);
                    const Icon = scan ? ScanLine : ICONS[action];
                    const key = `${job.id}:${action}`;
                    return (
                      <Button
                        key={action}
                        variant={i === actions.length - 1 ? "default" : "outline"}
                        className="h-11 cursor-pointer gap-1.5 transition active:scale-[0.97]"
                        disabled={busy != null}
                        onClick={() => {
                          if (action === "deliver") setDeliverJob(job);
                          else if (scan) setScanOpen(true);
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

              <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px]">
                {/* Discussion avec le client (sa société la lit). */}
                <Link
                  href={`/orders/${job.id}/chat`}
                  className="inline-flex min-h-9 items-center gap-1 font-semibold text-trust no-underline"
                >
                  <MessagesSquare className="size-3.5" /> Écrire au client
                </Link>
                {job.buyer.phone && IN_PROGRESS.includes(job.stage) && (
                  <a
                    href={`tel:${job.buyer.phone}`}
                    className="inline-flex min-h-9 items-center gap-1 font-semibold text-trust"
                  >
                    <Phone className="size-3.5" /> Appeler le client
                  </a>
                )}
                {job.shop.phone && IN_PROGRESS.includes(job.stage) && (
                  <a
                    href={`tel:${job.shop.phone}`}
                    className="inline-flex min-h-9 items-center gap-1 font-semibold text-trust"
                  >
                    <Store className="size-3.5" /> {job.shop.partner ? "Appeler le point de retrait" : "Appeler la boutique"}
                  </a>
                )}
                {IN_PROGRESS.includes(job.stage) && (
                  <button
                    type="button"
                    className="inline-flex min-h-9 cursor-pointer items-center gap-1 font-semibold text-amber-600 dark:text-amber-400"
                    onClick={() => setIncidentJob(job)}
                  >
                    <AlertTriangle className="size-3.5" /> Signaler un incident
                  </button>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      {tab === "ongoing" && shown.length === 0 ? (
        <EmptyState
          icon={Bike}
          title={["Aucune course en cours", dayFilterText(day)].filter(Boolean).join(" ")}
          body={hidden > 0 ? undefined : "Les nouvelles courses apparaissent ici dès qu’on te les confie."}
        />
      ) : null}

      {tab === "ongoing" && open && target && (
        <div className="mt-1">
          <p className="mb-2 text-xs font-semibold text-muted-foreground">
            {toStore ? `Itinéraire vers ${open.shop.name}` : "Itinéraire vers le client"}
          </p>
          <CourierLiveMap mode="courier" courier={here} destination={target} />
        </div>
      )}

      <ParcelScan
        open={scanOpen}
        onClose={() => setScanOpen(false)}
        position={() => freshPosition(lastFix.current)}
        onPickedUp={() => void load()}
      />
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
        onSubmit={async (job, type, note, photo, stop) => {
          if (stop) {
            const ok = await run(job, "fail", { incidentType: type, note: note || null, proofUrl: photo });
            if (ok) setIncidentJob(null);
            return;
          }
          const { res, data } = await fetchJson<{ error?: string }>(
            `/api/courier/jobs/${job.id}/incident`,
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ type, note: note || null, photoUrl: photo }),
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
  const lock = useRef(false);
  const refused = useRef("");

  function onScan(value: string) {
    if (value === refused.current) return;
    const proof = readHandoverProof(value, "camera");
    if ("error" in proof) {
      // Même mauvais QR toujours dans le cadre : un seul message.
      refused.current = value;
      toast.error(proof.error);
      return;
    }
    void submit(value);
  }

  async function submit(scanned?: string) {
    if (!job || lock.current) return;
    const raw = (scanned ?? code).trim();
    if (!raw) {
      toast.error("Scannez le QR du client, ou saisissez le code affiché dessous");
      return;
    }
    lock.current = true;
    setSending(true);
    const { res, data } = await fetchJson<{ error?: string }>("/api/orders/confirm-handover", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      // Toujours la course ouverte : le QR d'un autre colis est refusé.
      body: JSON.stringify(
        /^(\{|CHIPSHOP)/.test(raw)
          ? { orderId: job.id, qrPayload: raw }
          : { orderId: job.id, code: raw },
      ),
    });
    // 409 = déjà scanné : on continue vers la confirmation.
    if (!res.ok && res.status !== 409) {
      setSending(false);
      if (scanned) refused.current = scanned;
      lock.current = false;
      toast.error(data?.error ?? "Code non reconnu");
      return;
    }
    await onConfirmed(job);
    setSending(false);
    lock.current = false;
    refused.current = scanned ?? "";
    setCode("");
  }

  return (
    <Dialog open={job != null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Remettre le colis</DialogTitle>
          <DialogDescription>
            Demandez au client d’ouvrir sa commande, puis scannez son QR ou saisissez le code affiché dessous.
          </DialogDescription>
        </DialogHeader>
        <QrScanCamera paused={sending} onScan={onScan} className="min-h-[240px]" />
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
  onSubmit: (job: Job, type: string, note: string, photo: string | null, stop: boolean) => Promise<void>;
}) {
  const [type, setType] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [photos, setPhotos] = useState<string[]>([]);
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
        <PhotoInput camera photos={photos} onChange={setPhotos} label="Ajouter une photo (facultatif)" />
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
              La course passe en « échec ». Gardez le colis : vous demanderez ensuite son retour{" "}
              {job?.shop.partner ? "au point de retrait" : "à la boutique"}.
            </span>
          </span>
        </label>
        <Button
          className={cn("h-11 w-full cursor-pointer", stop && "bg-red-600 hover:bg-red-600/90")}
          disabled={!type || sending || !job}
          onClick={async () => {
            if (!job || !type) return;
            setSending(true);
            await onSubmit(job, type, note.trim(), photos[0] ?? null, stop);
            setSending(false);
          }}
        >
          {sending ? <Loader2 className="size-4 animate-spin" /> : stop ? "Arrêter et signaler" : "Signaler"}
        </Button>
      </DialogContent>
    </Dialog>
  );
}
