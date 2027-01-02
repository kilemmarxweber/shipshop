import type { LiveInfo } from "@/components/events/live-types";
import { eventWhen } from "@/lib/events/when";
import { formatMoney } from "@/lib/money";
import { Radio } from "lucide-react";
import Link from "next/link";

/** Bouton du direct sur la fiche d'un événement ; l'organisateur y prépare le sien. */
export function LiveEntry({ info }: { info: LiveInfo | null }) {
  if (!info || (!info.enabled && !info.staff)) return null;
  const href = `/events/${info.event.id}/direct`;
  const over = info.state === "ENDED" || info.state === "CANCELLED";
  if (info.enabled && over && !info.paid && !info.staff) return null;
  // Événement passé, pas encore payé : la rediffusion s'achète.
  const replayCents = info.enabled && info.state === "REPLAY" && !info.paid ? (info.passes.replayCents ?? 0) : 0;
  const label = !info.enabled
    ? "Diffuser cet événement en direct"
    : info.staff
      ? "Gérer le direct"
      : info.state === "LIVE"
        ? "Voir en direct"
        : info.state === "REPLAY"
          ? replayCents > 0
            ? `Revoir l’événement · ${formatMoney(replayCents, "USD")}`
            : "Revoir l’événement"
          : "Voir le direct";
  // Pas encore annoncé : c'est le bouton à faire remarquer (halo et battement).
  if (!info.enabled && !over) {
    return (
      <div className="mt-5">
        <div className="relative motion-safe:animate-broadcast-beat">
          <span
            aria-hidden
            className="pointer-events-none absolute inset-0 rounded-2xl border-2 border-red-600 opacity-0 motion-safe:animate-broadcast-ring"
          />
          <Link
            href={href}
            className="relative flex min-h-14 w-full items-center justify-center gap-2.5 rounded-2xl bg-red-600 px-4 py-2 text-center text-base font-extrabold text-white no-underline shadow-lg shadow-red-600/40 hover:bg-red-700"
          >
            <Radio className="size-5 shrink-0" />
            {label}
          </Link>
        </div>
        <p className="mt-2 text-center text-xs text-muted-foreground">
          Lancement prévu : {eventWhen(info.event.startsAt)}
        </p>
      </div>
    );
  }
  return (
    <div className="mt-4">
      <Link
        href={href}
        className={`flex h-11 w-full items-center justify-center gap-2 rounded-xl text-sm font-semibold ${
          info.enabled && info.state === "LIVE"
            ? "bg-red-600 text-white"
            : replayCents > 0
              ? "bg-primary text-primary-foreground"
              : "border border-border"
        }`}
      >
        {info.enabled && !replayCents ? <span className={`size-2 rounded-full ${info.state === "LIVE" ? "animate-pulse bg-white" : "bg-red-600"}`} /> : null}
        {label}
      </Link>
      {info.enabled && !over && !info.paid && info.state !== "REPLAY" ? (
        <p className="mt-1.5 text-center text-xs text-muted-foreground">5 minutes gratuites, puis billet ou forfait</p>
      ) : null}
      {replayCents > 0 ? (
        <p className="mt-1.5 text-center text-xs text-muted-foreground">Payée une fois, à revoir sans limite</p>
      ) : null}
    </div>
  );
}
