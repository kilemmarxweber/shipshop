"use client";

/**
 * « Économiseur de données » (comme dans l'app) : vidéos en 480p même sur une
 * bonne connexion. Réglage gardé dans ce navigateur.
 */
import { useSyncExternalStore } from "react";

const KEY = "video.dataSaver";
const listeners = new Set<() => void>();

export function dataSaverOn() {
  try {
    return localStorage.getItem(KEY) === "1";
  } catch {
    return false;
  }
}

export function setDataSaver(on: boolean) {
  try {
    localStorage.setItem(KEY, on ? "1" : "0");
  } catch {
    /* stockage interdit : réglage non gardé */
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}

export function useDataSaver() {
  return useSyncExternalStore(subscribe, dataSaverOn, () => false);
}
