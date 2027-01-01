import type { LiveInfo } from "@/components/events/live-types";
import Link from "next/link";

/** Bouton du direct sur la fiche d'un événement ; l'organisateur y prépare le sien. */
export function LiveEntry({ info }: { info: LiveInfo | null }) {
  if (!info || (!info.enabled && !info.staff)) return null;
  const href = `/events/${info.event.id}/direct`;
  const over = info.state === "ENDED" || info.state === "CANCELLED";
  if (info.enabled && over && !info.paid && !info.staff) return null;
  const label = !info.enabled
    ? "Diffuser cet événement en direct"
    : info.staff
      ? "Gérer le direct"
      : info.state === "LIVE"
        ? "Voir en direct"
        : info.state === "REPLAY"
          ? "Revoir l’événement"
          : "Voir le direct";
  return (
    <div className="mt-4">
      <Link
        href={href}
        className={`flex h-11 w-full items-center justify-center gap-2 rounded-xl text-sm font-semibold ${
          info.enabled && info.state === "LIVE" ? "bg-red-600 text-white" : "border border-border"
        }`}
      >
        {info.enabled ? <span className={`size-2 rounded-full ${info.state === "LIVE" ? "animate-pulse bg-white" : "bg-red-600"}`} /> : null}
        {label}
      </Link>
      {info.enabled && !over && !info.paid ? (
        <p className="mt-1.5 text-center text-xs text-muted-foreground">5 minutes gratuites, puis billet ou forfait</p>
      ) : null}
    </div>
  );
}
