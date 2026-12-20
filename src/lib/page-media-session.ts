"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { haltTrackedFeedMedia, holdFeedPlayback, isIosDevice } from "@/lib/try-play-media";

/**
 * Un seul écran a le droit de jouer du son :
 * la route visible, et seulement si l’onglet est au premier plan.
 */
type Listener = () => void;

const listeners = new Set<Listener>();
let route = "";
let documentVisible = true;
let tabVisible = true;
/** Fenêtres (connexion, « Compte créé ! ») qui mettent le son en pause. */
let holds = 0;
/** Directs en cours mis en pause : eux ne repartent pas tout seuls. */
let heldStreams: { node: HTMLMediaElement; muted: boolean }[] = [];

function notify() {
  for (const listener of listeners) listener();
}

export function getPageMediaRoute() {
  return route;
}

export function isPageMediaDocumentVisible() {
  return documentVisible;
}

export function isPageMediaLive(pageKey: string) {
  return Boolean(pageKey) && documentVisible && route === pageKey;
}

export function subscribePageMedia(listener: Listener) {
  listeners.add(listener);
  listener();
  return () => {
    listeners.delete(listener);
  };
}

function rewindMedia(node: HTMLMediaElement) {
  try {
    if (node.currentTime > 0.04) node.currentTime = 0;
  } catch {
    /* métadonnées pas prêtes */
  }
}

/** Quitter une route : coupe le son et remet la vidéo au début. */
export function pauseAllPageMedia() {
  if (typeof document === "undefined") return;
  if (isIosDevice()) haltTrackedFeedMedia();
  document.querySelectorAll("audio, video").forEach((node) => {
    if (!(node instanceof HTMLMediaElement)) return;
    if (!node.paused) node.pause();
    if (node.dataset.scrollAd === "1") return;
    if (!node.muted) node.muted = true;
    node.dataset.wantSound = "0";
    rewindMedia(node);
  });
}

/** Changer d’onglet feed : coupe, mute, et reprend à 0. */
export function resetAllPageMedia() {
  if (typeof document === "undefined") return;
  if (isIosDevice()) haltTrackedFeedMedia();
  document.querySelectorAll("audio, video").forEach((node) => {
    if (!(node instanceof HTMLMediaElement)) return;
    node.pause();
    node.muted = true;
    if (node.dataset.scrollAd === "1") return;
    try {
      node.currentTime = 0;
    } catch {
      /* iOS si métadonnées pas prêtes */
    }
  });
}

function holdStreams() {
  heldStreams = [...document.querySelectorAll<HTMLMediaElement>("audio, video")]
    .filter((node) => node.srcObject && !node.paused)
    .map((node) => ({ node, muted: node.muted }));
}

function resumeStreams() {
  for (const { node, muted } of heldStreams) {
    if (!node.isConnected || !node.srcObject) continue;
    node.muted = muted;
    void node.play().catch(() => undefined);
  }
  heldStreams = [];
}

function syncVisible() {
  const next = tabVisible && holds === 0;
  if (next === documentVisible) return;
  documentVisible = next;
  if (!next) pauseAllPageMedia();
  notify();
}

/**
 * Son et vidéos en pause tant que `active` est vrai, comme un onglet caché.
 * La lecture reprend seule à la fermeture (connecté ou annulé).
 */
export function usePageMediaHold(active: boolean) {
  useEffect(() => {
    if (!active) return;
    holds += 1;
    if (holds === 1) {
      holdStreams();
      holdFeedPlayback(true);
    }
    syncVisible();
    return () => {
      holds -= 1;
      if (holds === 0) holdFeedPlayback(false);
      syncVisible();
      if (holds === 0) resumeStreams();
    };
  }, [active]);
}

export function bindPageMediaRoute(next: string) {
  if (route === next) return false;
  route = next;
  return true;
}

function readClientPageKey() {
  if (typeof window === "undefined") return "";
  return getPageMediaRoute() || window.location.pathname;
}

/** À monter une fois dans le shell. */
export function useBindPageMediaSession() {
  const pathname = usePathname();
  const prevPath = useRef<string | null>(null);

  bindPageMediaRoute(pathname);

  useLayoutEffect(() => {
    bindPageMediaRoute(pathname);
    if (prevPath.current && prevPath.current !== pathname) {
      pauseAllPageMedia();
    }
    prevPath.current = pathname;
    notify();
  }, [pathname]);

  useEffect(() => {
    const syncVis = () => {
      tabVisible = !document.hidden;
      syncVisible();
    };
    tabVisible = !document.hidden;
    documentVisible = tabVisible && holds === 0;
    document.addEventListener("visibilitychange", syncVis);
    return () => document.removeEventListener("visibilitychange", syncVis);
  }, []);
}

/** Clé figée au montage (page en cache Next reste muette), corrigée après hydratation. */
export function useFrozenPageKey() {
  const [pageKey, setPageKey] = useState(readClientPageKey);

  useLayoutEffect(() => {
    const next = readClientPageKey();
    if (next && next !== pageKey) setPageKey(next);
  }, [pageKey]);

  return pageKey;
}

export function usePageMediaLive() {
  const pageKey = useFrozenPageKey();
  const [live, setLive] = useState(() => isPageMediaLive(pageKey));

  useLayoutEffect(() => {
    setLive(isPageMediaLive(pageKey));
  }, [pageKey]);

  useEffect(() => {
    return subscribePageMedia(() => setLive(isPageMediaLive(pageKey)));
  }, [pageKey]);

  return live;
}
