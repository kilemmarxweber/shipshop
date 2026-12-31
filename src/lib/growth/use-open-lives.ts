"use client";

import type { FeedLive } from "@/components/feed-live-badge";
import { fetchJson } from "@/lib/fetch-json";
import { invalidateGrowthSurface } from "@/lib/growth/use-growth-surface";
import { useEffect, useState } from "react";

const OPEN_LIVES_EVENT = "ss:open-lives";
const POLL_OPEN_MS = 5_000;
const POLL_IDLE_MS = 30_000;

export function notifyLiveEnded() {
  invalidateGrowthSurface();
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(OPEN_LIVES_EVENT));
  }
}

/** Ping immédiat après démarrage / fin de live (rafraîchit le fil). */
export function notifyOpenLivesChanged() {
  invalidateGrowthSurface();
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(OPEN_LIVES_EVENT));
  }
}

function onlyOpen(rows: FeedLive[] | undefined): FeedLive[] {
  return (rows ?? []).filter(
    (row) => row.status === "LIVE" || row.status === "PAUSED",
  );
}

export function useOpenLives() {
  const [lives, setLives] = useState<FeedLive[]>([]);

  useEffect(() => {
    let cancelled = false;
    let timer = 0;

    const clear = () => {
      if (timer) window.clearTimeout(timer);
      timer = 0;
    };
    /** Onglet caché : plus rien ne part, le retour relance aussitôt. */
    const schedule = (ms: number) => {
      clear();
      if (!document.hidden) timer = window.setTimeout(() => void pull(), ms);
    };

    const pull = async () => {
      try {
        const { res, data } = await fetchJson<{ lives?: FeedLive[] }>(
          `/api/growth/lives?t=${Date.now()}`,
          { credentials: "same-origin", cache: "no-store" },
        );
        if (cancelled) return;
        // Challenge HTML / erreur → ne pas vider un cache encore utile ; retry idle.
        if (!res.ok || !data || !Array.isArray(data.lives)) {
          schedule(POLL_IDLE_MS);
          return;
        }
        const next = onlyOpen(data.lives);
        setLives(next);
        schedule(next.length ? POLL_OPEN_MS : POLL_IDLE_MS);
      } catch {
        if (cancelled) return;
        schedule(POLL_IDLE_MS);
      }
    };

    void pull();
    const onPing = () => void pull();
    window.addEventListener(OPEN_LIVES_EVENT, onPing);
    const onVisibility = () => {
      if (document.hidden) clear();
      else void pull();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      cancelled = true;
      clear();
      window.removeEventListener(OPEN_LIVES_EVENT, onPing);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  return lives;
}
