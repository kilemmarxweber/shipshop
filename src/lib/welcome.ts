"use client";

import { useSyncExternalStore } from "react";

/** Compte tout juste créé : ce que la page « Compte créé ! » affiche. */
export type Welcome = {
  name: string;
  /** Inscrit sans numéro : on rappelle d'ajouter le vrai WhatsApp. */
  noPhone: boolean;
};

let current: Welcome | null = null;
const listeners = new Set<() => void>();

function set(next: Welcome | null) {
  current = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export const showWelcome = (welcome: Welcome) => set(welcome);
export const closeWelcome = () => set(null);

export function useWelcome(): Welcome | null {
  return useSyncExternalStore(subscribe, () => current, () => null);
}

/** « Merveille Kabongo » → « Merveille K. » : prénom et initiale. */
export function shortName(full: string) {
  const parts = full.trim().split(/\s+/).filter(Boolean);
  if (parts.length < 2) return parts[0] ?? "";
  return `${parts[0]} ${parts[parts.length - 1]!.charAt(0).toUpperCase()}.`;
}
