"use client";

/**
 * Événements publics de Découvrir : la dernière liste reste en mémoire et sur
 * l'appareil, elle s'affiche donc tout de suite, puis se rafraîchit. La
 * coquille la demande avant l'ouverture de l'onglet (comme l'application).
 */
import { useEffect, useSyncExternalStore } from "react";

import { fetchJson } from "@/lib/fetch-json";
import { eventPosterUrl } from "@/lib/tickets/posters";

export type PublicEventCard = {
  id: string;
  title: string;
  organizerName: string;
  organizerKind?: string;
  imageUrl: string | null;
  startsAt: string;
  endsAt: string;
  liveEnabled?: boolean;
};

/** Seuls les événements pas encore finis sont mis en avant (même avec une liste gardée). */
export const upcomingEvents = (events: PublicEventCard[]) =>
  events.filter((event) => new Date(event.endsAt).getTime() > Date.now());

const STORE = "public-events.v3";
const FRESH_MS = 60_000;

let memory: PublicEventCard[] | null = null;
let pending = false;
let fetchedAt = 0;
const listeners = new Set<() => void>();

/** Affiche à la taille d'une carte : moins lourde que celle de la fiche. */
export function eventCardPoster(event: Pick<PublicEventCard, "id" | "imageUrl">) {
  return eventPosterUrl(event.imageUrl, event.id).replace("w=900", "w=600");
}

function publish(events: PublicEventCard[]) {
  memory = events;
  listeners.forEach((listener) => listener());
}

export function prefetchPublicEvents() {
  if (typeof window === "undefined" || pending || Date.now() - fetchedAt < FRESH_MS) return;
  pending = true;
  void fetchJson<{ events?: PublicEventCard[] }>("/api/events")
    .then(({ res, data }) => {
      if (!res.ok || !data?.events) {
        // Rien de connu et pas de réponse : la section se retire.
        if (!read()) publish([]);
        return;
      }
      fetchedAt = Date.now();
      const events = data.events.map(
        ({ id, title, organizerName, organizerKind, imageUrl, startsAt, endsAt, liveEnabled }) => ({
          id,
          title,
          organizerName,
          organizerKind,
          imageUrl,
          startsAt,
          endsAt,
          liveEnabled,
        }),
      );
      // Premières affiches téléchargées d'avance.
      for (const event of events.slice(0, 3)) new window.Image().src = eventCardPoster(event);
      try {
        localStorage.setItem(STORE, JSON.stringify(events));
      } catch {
        /* stockage plein ou fermé : la mémoire suffit */
      }
      publish(events);
    })
    .catch(() => {
      if (!read()) publish([]);
    })
    .finally(() => {
      pending = false;
    });
}

function read() {
  if (memory) return memory;
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(STORE) ?? "null");
    if (Array.isArray(stored)) memory = stored as PublicEventCard[];
  } catch {
    /* liste illisible : on attend le réseau */
  }
  return memory;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** `null` tant que la liste n'est pas connue (toute première visite). */
export function usePublicEvents() {
  const events = useSyncExternalStore(subscribe, read, () => null);
  useEffect(() => prefetchPublicEvents(), []);
  return events;
}
