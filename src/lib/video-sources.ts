"use client";

/**
 * Qualité des vidéos courtes sur le site : 720p sur une bonne connexion,
 * 480p en connexion lente ou en mode « économie de données » du navigateur.
 * Sans versions prêtes (ou VIDEO_PIPELINE ≠ on), l'URL d'origine est gardée.
 * Les vidéos affichées en même temps sont demandées en une seule requête.
 */
import { useEffect, useState } from "react";
import { dataSaverOn } from "@/lib/video-prefs";

export type VideoSourceSet = {
  durationMs: number | null;
  width: number | null;
  height: number | null;
  posterUrl: string | null;
  mp4: { label: string; width: number; height: number; url: string; kbps: number }[];
};

const known = new Map<string, { set: VideoSourceSet | null; at: number }>();
const waiting = new Map<string, ((set: VideoSourceSet | null) => void)[]>();
let timer: ReturnType<typeof setTimeout> | null = null;
const MISS_TTL_MS = 10 * 60_000;
/** Changement de source permis tant que la lecture n'a pas vraiment commencé. */
const SWITCH_WINDOW_MS = 1500;

function eligible(url: string) {
  return /\/uploads\/[^?#]+\.(mp4|mov|webm|m4v)(\?|#|$)/i.test(url);
}

function cached(url: string) {
  const hit = known.get(url);
  if (!hit) return undefined;
  if (!hit.set && Date.now() - hit.at > MISS_TTL_MS) return undefined;
  return hit.set;
}

async function flush() {
  timer = null;
  const urls = [...waiting.keys()].slice(0, 100);
  const callbacks = urls.map((u) => [u, waiting.get(u) ?? []] as const);
  for (const u of urls) waiting.delete(u);
  let sources: Record<string, VideoSourceSet> = {};
  try {
    const res = await fetch("/api/videos/sources", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ urls }),
    });
    if (res.ok) sources = ((await res.json()) as { sources?: Record<string, VideoSourceSet> }).sources ?? {};
  } catch {
    // Hors ligne : vidéo d'origine.
  }
  for (const [u, cbs] of callbacks) {
    const set = sources[u]?.mp4?.length ? sources[u] : null;
    known.set(u, { set, at: Date.now() });
    for (const cb of cbs) cb(set);
  }
  if (waiting.size) timer = setTimeout(() => void flush(), 30);
}

export function fetchVideoSources(url: string): Promise<VideoSourceSet | null> {
  const hit = cached(url);
  if (hit !== undefined) return Promise.resolve(hit);
  return new Promise((resolve) => {
    const list = waiting.get(url) ?? [];
    list.push(resolve);
    waiting.set(url, list);
    timer ??= setTimeout(() => void flush(), 30);
  });
}

/** Demande d'avance les versions des vidéos d'une liste (stories suivantes…). */
export function prefetchVideoSources(urls: (string | null | undefined)[]) {
  for (const url of urls) {
    if (url && eligible(url)) void fetchVideoSources(url);
  }
}

function wantsHigh() {
  if (typeof navigator === "undefined") return true;
  if (dataSaverOn()) return false;
  const conn = (navigator as Navigator & {
    connection?: { effectiveType?: string; saveData?: boolean };
  }).connection;
  // Sans information (Safari, Firefox) : connexion jugée bonne.
  return !conn || (!conn.saveData && (conn.effectiveType ?? "4g") === "4g");
}

export function pickRendition(set: VideoSourceSet | null, high: boolean) {
  if (!set?.mp4.length) return null;
  const target = high ? "720p" : "480p";
  const exact = set.mp4.find((r) => r.label === target);
  if (exact) return exact.url;
  return (high ? set.mp4[set.mp4.length - 1] : set.mp4[0]).url;
}

function choose(url: string, set: VideoSourceSet | null) {
  return pickRendition(set, wantsHigh()) ?? url;
}

/** URL à donner au <video> : version adaptée si connue, sinon l'original. */
export function usePlayableVideoSrc(src: string | null | undefined) {
  const [state, setState] = useState<{ src: string | null | undefined; chosen: string | null | undefined }>(
    () => {
      const hit = src && eligible(src) ? cached(src) : null;
      return { src, chosen: src && hit ? choose(src, hit) : src };
    },
  );

  useEffect(() => {
    if (!src || !eligible(src)) return;
    const mountedAt = Date.now();
    let alive = true;
    void fetchVideoSources(src).then((set) => {
      if (!alive) return;
      const late = Date.now() - mountedAt > SWITCH_WINDOW_MS;
      setState((prev) => (prev.src === src && late ? prev : { src, chosen: choose(src, set) }));
    });
    return () => {
      alive = false;
    };
  }, [src]);

  return state.src === src ? state.chosen : src;
}
