"use client";

import { fetchJson } from "@/lib/fetch-json";
import { eventPosterUrl } from "@/lib/tickets/posters";
import Link from "next/link";
import { useEffect, useState } from "react";

type TodayLive = {
  id: string;
  title: string;
  imageUrl: string | null;
  organizerName: string;
  startsAt: string;
  live: boolean;
};

/** Alerte des événements diffusés aujourd'hui, avec le bouton du direct. */
export function TodayLives() {
  const [events, setEvents] = useState<TodayLive[]>([]);

  useEffect(() => {
    let alive = true;
    const load = () => {
      if (document.hidden) return;
      void fetchJson<{ events?: TodayLive[] }>(`/api/events/today?tz=${new Date().getTimezoneOffset()}`)
        .then(({ res, data }) => {
          if (alive && res.ok && data?.events) setEvents(data.events);
        })
        .catch(() => {});
    };
    load();
    const timer = setInterval(load, 30_000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, []);

  if (!events.length) return null;
  return (
    <section className="mb-6 space-y-2" aria-label="Directs du jour">
      {events.map((event) => (
        <div key={event.id} className="flex items-center gap-3 rounded-2xl border border-red-500/40 bg-red-500/10 p-3">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={eventPosterUrl(event.imageUrl, event.id)}
            alt=""
            className="size-14 shrink-0 rounded-xl object-cover"
          />
          <div className="min-w-0 flex-1">
            <p className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-red-700 dark:text-red-400">
              <span className={`size-2 rounded-full bg-red-600 ${event.live ? "animate-pulse" : ""}`} />
              {event.live
                ? "En direct maintenant"
                : `Aujourd’hui à ${new Date(event.startsAt).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })}`}
            </p>
            <p className="truncate text-sm font-semibold">{event.title}</p>
            <p className="truncate text-xs text-muted-foreground">
              5 min gratuites · {event.organizerName}
            </p>
          </div>
          <Link
            href={`/events/${event.id}/direct`}
            className="inline-flex h-10 shrink-0 items-center rounded-full bg-red-600 px-4 text-sm font-semibold text-white"
          >
            {event.live ? "Voir en direct" : "Direct"}
          </Link>
        </div>
      ))}
    </section>
  );
}
