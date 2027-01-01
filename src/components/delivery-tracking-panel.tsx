"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  Bike,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Loader2,
  MessageCircle,
  MessagesSquare,
  Package,
  Phone,
  Share2,
  Store,
  WifiOff,
} from "lucide-react";
import { toast } from "sonner";
import { chatIntro, whatsappHref } from "@/lib/delivery-chat-client";
import { fetchJson } from "@/lib/fetch-json";
import {
  formatDistanceM,
  formatEtaMin,
  isActiveStage,
  isFailedStage,
  etaTitle,
  riderHeadline,
  trackingRefreshMs,
  type DeliveryStage,
  type TrackingView,
} from "@/lib/delivery-tracking-client";
import { cn } from "@/lib/utils";
import { copyText } from "@/lib/copy-text";

const TrackingMap = dynamic(() => import("@/components/tracking-map"), {
  ssr: false,
  loading: () => (
    <div className="grid h-full place-items-center bg-[#EEF1EC]">
      <Loader2 className="size-6 animate-spin text-trust" />
    </div>
  ),
});

const DEFAULT_STEPS: TrackingView["timeline"] = [
  { key: "PENDING", label: "Commande confirmée", done: true, current: true, at: null },
  { key: "PICKED_UP", label: "Colis récupéré", done: false, current: false, at: null },
  { key: "IN_TRANSIT", label: "En route", done: false, current: false, at: null },
  { key: "DELIVERED", label: "Livrée", done: false, current: false, at: null },
];

/**
 * Suivi de livraison en direct (port de l'écran mobile) : carte,
 * livreur à moto, itinéraire, ETA, étapes, contact et historique.
 * Données réelles de `/api/orders/{id}/tracking` ; aucune position simulée.
 */
export function DeliveryTrackingPanel({
  orderId,
  fallbackShopName,
  onStageChange,
}: {
  orderId: string;
  fallbackShopName: string;
  /** Appelé quand l'étape change, pour recharger la commande. */
  onStageChange?: (stage: DeliveryStage) => void;
}) {
  const [view, setView] = useState<TrackingView | null>(null);
  const [error, setError] = useState(false);
  const [history, setHistory] = useState(false);
  const lastStage = useRef<DeliveryStage | null>(null);
  const stageCb = useRef(onStageChange);
  useEffect(() => {
    stageCb.current = onStageChange;
  }, [onStageChange]);

  const load = useCallback(async (signal?: AbortSignal) => {
    const { res, data } = await fetchJson<{ tracking?: TrackingView }>(
      `/api/orders/${orderId}/tracking`,
      { cache: "no-store", signal },
    );
    // Panneau démonté, masqué ou passé à une autre commande : on ignore.
    if (signal?.aborted) return null;
    if (!res.ok || !data?.tracking) {
      setError(true);
      return null;
    }
    setError(false);
    setView(data.tracking);
    const stage = data.tracking.stage;
    if (lastStage.current && lastStage.current !== stage) stageCb.current?.(stage);
    lastStage.current = stage;
    return data.tracking;
  }, [orderId]);

  // Rythme adaptatif : 4 s pendant la course, 15 s avant, arrêt après.
  // En pause quand l'onglet est caché. Une seule boucle à la fois : la
  // requête en cours est annulée au démontage (ou quand la page est masquée).
  useEffect(() => {
    const ctrl = new AbortController();
    let timer: ReturnType<typeof setTimeout> | null = null;
    let running = false;
    async function tick() {
      timer = null;
      if (running || ctrl.signal.aborted) return;
      running = true;
      const next = await load(ctrl.signal).catch(() => null);
      running = false;
      if (ctrl.signal.aborted) return;
      const wait = trackingRefreshMs(next);
      if (wait != null && !document.hidden) timer = setTimeout(tick, wait);
    }
    function onVisible() {
      if (document.hidden) {
        if (timer) clearTimeout(timer);
        timer = null;
      } else if (!timer && !running) {
        void tick();
      }
    }
    void tick();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      ctrl.abort();
      if (timer) clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [load]);

  const stage = view?.stage ?? "PENDING";
  const headline = riderHeadline(stage, view?.order.status, view?.loss);
  const shopPoint =
    view?.shop.location.lat != null && view.shop.location.lng != null
      ? { lat: view.shop.location.lat, lng: view.shop.location.lng }
      : null;

  async function share() {
    if (!view) return;
    const text = `Ma commande Kuetu Shop #${view.order.ref} chez ${view.shop.name} : ${view.stageLabel}.`;
    try {
      if (navigator.share) {
        await navigator.share({ text });
      } else if (await copyText(text)) {
        toast.success("Statut copié");
      }
    } catch {
      /* partage annulé */
    }
  }

  return (
    <section
      aria-label="Suivi de livraison"
      className="overflow-hidden rounded-3xl border border-border bg-white text-[#111827] shadow-sm dark:bg-surface dark:text-foreground"
    >
      {/* En-tête boutique */}
      <header className="flex items-center gap-3 bg-[#00855A] px-4 py-3 text-white">
        <div className="grid size-11 shrink-0 place-items-center overflow-hidden rounded-full bg-white">
          {view?.shop.logoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={view.shop.logoUrl} alt="" className="size-full object-cover" />
          ) : (
            <Store className="size-5 text-[#00855A]" />
          )}
        </div>
        <div className="min-w-0 flex-1">
          <p className="truncate text-base font-extrabold">{view?.shop.name ?? fallbackShopName}</p>
          <p className="text-xs text-white/85">
            Commande #{view?.order.ref ?? orderId.slice(-6).toUpperCase()}
          </p>
        </div>
        {view?.live && (
          <span className="flex shrink-0 items-center gap-1.5 rounded-full bg-white/15 px-2.5 py-1 text-[11px] font-bold">
            <span className="size-2 animate-pulse rounded-full bg-[#00C853]" />
            En direct
          </span>
        )}
        <button
          type="button"
          onClick={() => void share()}
          disabled={!view}
          className="grid size-10 shrink-0 cursor-pointer place-items-center rounded-full transition hover:bg-white/10 active:scale-95 disabled:opacity-50"
          aria-label="Partager le suivi"
        >
          <Share2 className="size-5" />
        </button>
      </header>

      {/* Carte + ETA */}
      <div className="relative h-[320px] sm:h-[380px]">
        {view ? (
          <TrackingMap
            courier={view.position}
            destination={view.destination}
            shop={shopPoint}
            route={view.route?.path ?? null}
            live={view.live}
            stale={view.position?.stale}
          />
        ) : (
          <div className="grid h-full place-items-center bg-[#EEF1EC] text-sm font-semibold text-[#6B7280]">
            {error ? "Suivi indisponible pour le moment" : <Loader2 className="size-6 animate-spin text-trust" />}
          </div>
        )}
        {view && <EtaCard view={view} />}
      </div>

      {/* Feuille du bas */}
      <div className="relative -mt-5 rounded-t-3xl bg-white px-4 pb-4 pt-5 shadow-[0_-6px_16px_rgba(0,0,0,0.08)] dark:bg-surface">
        <Stepper view={view} />
        <div className="my-4 h-px bg-[#E5E7EB] dark:bg-border" />
        <div className="flex items-center gap-3">
          <div className="grid size-13 shrink-0 place-items-center overflow-hidden rounded-full bg-[#00C853]">
            {view?.courier?.photoUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={view.courier.photoUrl} alt="" className="size-full object-cover" />
            ) : (
              <Bike className="size-6 text-white" />
            )}
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-base font-extrabold">{headline.title}</p>
            <p className="truncate text-sm text-[#6B7280] dark:text-muted-foreground">
              {[view?.courier?.name, headline.sub].filter(Boolean).join(" · ")}
            </p>
          </div>
          {view?.courier?.phone && (
            <a
              href={`tel:${view.courier.phone}`}
              className="grid size-13 shrink-0 place-items-center rounded-full bg-[#00C853]/15 text-[#00855A] transition hover:bg-[#00C853]/25 active:scale-95"
              aria-label={`Appeler ${view.courier.name}`}
            >
              <Phone className="size-5" />
            </a>
          )}
        </div>
        {/* Pendant la course : l'acheteur écrit au livreur ici ou sur WhatsApp. */}
        {view?.courier?.phone && view.viewer === "buyer" ? (
          <div className="mt-3 flex gap-2">
            {view.courier.inApp ? (
              <Link
                href={`/orders/${orderId}/chat`}
                className="flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl border border-black/10 bg-[#00C853]/10 text-sm font-extrabold text-[#0B3D23] no-underline dark:border-border dark:text-foreground"
              >
                <MessagesSquare className="size-4.5 text-[#00855A]" />
                Écrire
              </Link>
            ) : null}
            {whatsappHref(view.courier.phone) ? (
              <a
                href={whatsappHref(view.courier.phone, chatIntro(view.order.product.title)) ?? undefined}
                target="_blank"
                rel="noreferrer"
                title="WhatsApp : message ou appel"
                className="flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl border border-black/10 bg-[#00C853]/10 text-sm font-extrabold text-[#0B3D23] no-underline dark:border-border dark:text-foreground"
              >
                <MessageCircle className="size-4.5 text-[#128C7E] dark:text-[#25D366]" />
                WhatsApp
              </a>
            ) : null}
          </div>
        ) : null}

        {view?.order.deliveryAddress && (
          <p className="mt-3 rounded-xl bg-[#F3F4F6] px-3 py-2 text-xs text-[#374151] dark:bg-surface-2 dark:text-muted-foreground">
            📍 {view.order.deliveryAddress}
          </p>
        )}

        {view && view.proofs.length > 0 && (
          <div className="mt-3 flex gap-2 overflow-x-auto">
            {view.proofs
              .filter((p) => p.url)
              .map((p) => (
                <a key={p.id} href={p.url!} target="_blank" rel="noreferrer" className="shrink-0">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={p.url!} alt="Preuve de livraison" className="size-16 rounded-xl object-cover" />
                </a>
              ))}
          </div>
        )}

        <button
          type="button"
          onClick={() => setHistory((v) => !v)}
          className="mt-3 flex min-h-9 w-full cursor-pointer items-center justify-center gap-1.5 text-sm font-bold text-[#00855A] dark:text-trust"
          aria-expanded={history}
        >
          {history ? "Masquer l’historique" : "Voir l’historique"}
          {history ? <ChevronDown className="size-4" /> : <ChevronUp className="size-4" />}
        </button>
        {history && <History view={view} />}
      </div>
    </section>
  );
}

function useMinuteClock() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

function EtaCard({ view }: { view: TrackingView }) {
  const now = useMinuteClock();
  // Commande confirmée, colis pas encore récupéré : estimation « ≈ ».
  const planned = view.etaKind === "plan";
  const active = isActiveStage(view.stage) || planned;
  const eta = formatEtaMin(view.etaMinutes);
  const distance = formatDistanceM(view.distanceM);
  const minutesAgo = view.position
    ? Math.max(0, Math.round((now - new Date(view.position.recordedAt).getTime()) / 60000))
    : null;
  return (
    <div className="pointer-events-none absolute left-3 right-16 top-3 z-[500] flex flex-col items-start gap-2">
      <div className="flex items-center gap-3 rounded-2xl bg-white px-4 py-3 text-[#111827] shadow-lg">
        <Clock className="size-7 text-[#00855A]" />
        <div>
          <p className="text-xs font-semibold text-[#6B7280]">
            {active ? etaTitle(view) : view.stageLabel}
          </p>
          <div className="mt-0.5 flex items-center gap-2.5">
            <span className="text-2xl font-extrabold leading-none">{active && eta ? `${planned ? "≈ " : ""}${eta}` : "—"}</span>
            {active && distance && (
              <>
                <span className="h-5 w-px bg-[#E5E7EB]" />
                <span className="text-sm font-semibold">{distance}</span>
              </>
            )}
          </div>
        </div>
      </div>
      {view.position?.stale && (
        <div className="flex items-center gap-1.5 rounded-lg bg-[#FEF3C7] px-2.5 py-1.5 text-[11px] font-bold text-[#92400E]">
          <WifiOff className="size-3.5" />
          Signal GPS perdu · dernière position il y a {minutesAgo} min
        </div>
      )}
    </div>
  );
}

function Stepper({ view }: { view: TrackingView | null }) {
  const steps = view?.timeline ?? DEFAULT_STEPS;
  const failed = isFailedStage(view?.stage);
  return (
    <div>
      <ol className="flex">
        {steps.map((step, index) => {
          const active = step.current && step.key === "IN_TRANSIT";
          const next = steps[index + 1];
          return (
            <li key={step.key} className="flex flex-1 flex-col items-center">
              <div className="flex h-12 w-full items-center">
                <span
                  className={cn(
                    "h-[3px] flex-1 rounded-full bg-[#E5E7EB] dark:bg-border",
                    index === 0 && "opacity-0",
                    step.done && "bg-[#00C853] dark:bg-[#00C853]",
                  )}
                />
                <span
                  key={`${step.key}:${step.done ? 1 : 0}:${active ? 1 : 0}`}
                  className={cn(
                    "grid shrink-0 place-items-center rounded-full animate-in zoom-in-50 duration-300",
                    active
                      ? "size-11 border-4 border-[#00C853]/25 bg-[#00855A] text-white"
                      : step.done
                        ? "size-7.5 bg-[#00C853] text-white"
                        : "size-7.5 border border-[#E5E7EB] bg-[#F3F4F6] text-[#9CA3AF] dark:border-border dark:bg-surface-2",
                  )}
                  aria-current={step.current ? "step" : undefined}
                >
                  {active ? (
                    <Bike className="size-5" />
                  ) : step.done ? (
                    <Check className="size-4" strokeWidth={3} />
                  ) : (
                    <Package className="size-4" />
                  )}
                </span>
                <span
                  className={cn(
                    "h-[3px] flex-1 rounded-full bg-[#E5E7EB] dark:bg-border",
                    !next && "opacity-0",
                    next?.done && "bg-[#00C853] dark:bg-[#00C853]",
                  )}
                />
              </div>
              <span
                className={cn(
                  "mt-1.5 px-0.5 text-center text-[11px] font-semibold leading-tight text-[#6B7280] dark:text-muted-foreground",
                  step.done && "text-[#111827] dark:text-foreground",
                )}
              >
                {step.label}
                {step.at && step.done && (
                  <span className="mt-0.5 block text-[10px] font-normal text-[#9CA3AF]">
                    {new Date(step.at).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })}
                  </span>
                )}
              </span>
            </li>
          );
        })}
      </ol>
      {failed && (
        <p className="mt-2 text-center font-extrabold text-[#B91C1C]">{view?.stageLabel}</p>
      )}
    </div>
  );
}

function History({ view }: { view: TrackingView | null }) {
  if (!view?.history.length) {
    return (
      <p className="mt-1 text-sm text-[#6B7280] dark:text-muted-foreground">
        Aucune étape enregistrée pour l’instant.
      </p>
    );
  }
  return (
    <ul className="mt-1 max-h-64 space-y-2.5 overflow-y-auto">
      {[...view.history].reverse().map((item) => (
        <li key={item.id} className="flex items-start gap-2.5">
          <span className="mt-1.5 size-2 shrink-0 rounded-full bg-[#00C853]" />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-bold">{item.label ?? item.note ?? "Commande mise à jour"}</p>
            {item.label && item.note && (
              <p className="text-xs text-[#6B7280] dark:text-muted-foreground">{item.note}</p>
            )}
          </div>
          <time className="shrink-0 text-xs text-[#6B7280] dark:text-muted-foreground">
            {new Date(item.at).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })}
          </time>
        </li>
      ))}
    </ul>
  );
}
