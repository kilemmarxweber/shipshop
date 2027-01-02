"use client";

import { eventWhen } from "@/lib/events/when";
import { fetchJson } from "@/lib/fetch-json";
import { formatMoney } from "@/lib/money";
import { eventPosterUrl } from "@/lib/tickets/posters";
import Link from "next/link";
import { useEffect, useState } from "react";

export type EventHit = {
  id: string;
  title: string;
  imageUrl: string | null;
  organizerName: string;
  venue: string;
  city: string;
  startsAt: string;
  liveEnabled: boolean;
  over: boolean;
  hasReplay: boolean;
  replayCents?: number;
  paid: boolean;
  organizer: boolean;
};

/** Événements trouvés par la recherche de Découvrir (vide tant que rien n'est tapé). */
export function useEventSearch(q: string, userId: string | null) {
  const [found, setFound] = useState<{ key: string; events: EventHit[] } | null>(null);
  const key = q.trim().length < 2 ? "" : `${userId ?? ""}:${q.trim()}`;

  useEffect(() => {
    if (!key) return;
    let alive = true;
    void fetchJson<{ events?: EventHit[] }>(`/api/events/search?q=${encodeURIComponent(q.trim())}`)
      .then(({ res, data }) => {
        if (alive) setFound({ key, events: res.ok && data?.events ? data.events : [] });
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [key, q]);

  return found && found.key === key ? found.events : [];
}

/** Ce qu'on peut faire avec : revoir (payé ou à payer), billet déjà payé, ou direct annoncé. */
function tag(event: EventHit) {
  if (event.over) {
    if (!event.hasReplay) return "Terminé";
    if (event.paid || event.organizer) return "Revoir";
    return event.replayCents ? `Revoir · ${formatMoney(event.replayCents, "USD")}` : "Terminé";
  }
  if (event.paid) return "Payé";
  if (event.organizer) return "Organisateur";
  return event.liveEnabled ? "● Direct" : null;
}

export function EventSearchResults({ events }: { events: EventHit[] }) {
  if (!events.length) return null;
  return (
    <section className="mb-6">
      <h2 className="mb-3 font-heading text-[1.05rem] font-bold tracking-tight">Événements</h2>
      <ul className="space-y-2">
        {events.map((event) => {
          // La rediffusion (à voir ou à acheter) est sur l'écran du direct ; l'organisateur l'y envoie aussi.
          const replay = event.over && event.liveEnabled && (event.hasReplay || event.paid || event.organizer);
          const badge = tag(event);
          return (
            <li key={event.id}>
              <Link
                href={replay ? `/events/${event.id}/direct` : `/events/${event.id}`}
                className="flex items-center gap-3 rounded-2xl border border-border bg-surface p-3 no-underline"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={eventPosterUrl(event.imageUrl, event.id)} alt="" className="size-14 rounded-xl object-cover" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-semibold text-foreground">{event.title}</span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {event.organizerName} · {[event.venue, event.city].filter(Boolean).join(", ")}
                  </span>
                  <span className="block text-xs font-bold text-foreground">{eventWhen(event.startsAt)}</span>
                </span>
                {badge ? (
                  <span
                    className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold ${
                      badge === "● Direct" ? "bg-red-600 text-white" : "bg-muted text-foreground"
                    }`}
                  >
                    {badge}
                  </span>
                ) : null}
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
