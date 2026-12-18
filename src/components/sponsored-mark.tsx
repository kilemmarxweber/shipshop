"use client";

import { Zap } from "lucide-react";
import { useEffect, useRef } from "react";
import { cn } from "@/lib/utils";

/* ---------------- Suivi ShipBoost (jeton signé) ---------------- */

/** Jeton de placement reçu avec la carte (`boost` dans /api/products). */
export type BoostSlot = { token: string; minMs?: number; minRatioPct?: number };

type BoostEvent = { t: string; k: "impression" | "dwell" | "click"; ms?: number; r?: number; at: number };

const SEEN_KEY = "shipboost:seen:v2";
let queue: BoostEvent[] = [];
let timer: number | null = null;
let seen: Set<string> | null = null;

function seenSet() {
  if (seen) return seen;
  try {
    seen = new Set(JSON.parse(sessionStorage.getItem(SEEN_KEY) ?? "[]") as string[]);
  } catch {
    seen = new Set();
  }
  return seen;
}

function flush() {
  if (timer) window.clearTimeout(timer);
  timer = null;
  if (!queue.length) return;
  const events = queue.slice(0, 30);
  queue = queue.slice(30);
  const body = JSON.stringify({ events });
  // sendBeacon survit à la navigation (clic → fiche produit).
  const sent = navigator.sendBeacon?.("/api/boost/track", body);
  if (!sent) {
    void fetch("/api/boost/track", { method: "POST", body, keepalive: true }).catch(
      () => {},
    );
  }
  if (queue.length) timer = window.setTimeout(flush, 1500);
}

/**
 * Le serveur vérifie le jeton, les seuils et déduplique ; ici on évite
 * seulement les renvois inutiles (une impression et un clic par placement).
 */
export function trackBoost(
  slot: BoostSlot | null | undefined,
  kind: BoostEvent["k"],
  extra: { ms?: number; r?: number } = {},
) {
  if (typeof window === "undefined" || !slot?.token) return;
  if (kind !== "dwell") {
    const key = `${kind}:${slot.token.slice(-22)}`;
    const set = seenSet();
    if (set.has(key)) return;
    set.add(key);
    try {
      sessionStorage.setItem(SEEN_KEY, JSON.stringify([...set].slice(-400)));
    } catch {
      /* quota */
    }
  }
  queue.push({ t: slot.token, k: kind, at: Date.now(), ...extra });
  if (kind === "click") flush();
  else if (!timer) timer = window.setTimeout(flush, 4000);
}

if (typeof window !== "undefined") {
  window.addEventListener("pagehide", flush);
}

/* ---------------- Badge ---------------- */

/**
 * Badge « Sponsorisé » d'un produit ShipBoost. Impression visible : la carte
 * reste à ≥ 50 % à l'écran pendant ≥ 1 s (seuils envoyés par le serveur) ;
 * clic sur la carte qui le contient. Sans jeton : badge seul, rien n'est compté.
 */
export function SponsoredMark({
  productId,
  boost,
  className,
}: {
  productId: string;
  boost?: BoostSlot | null;
  className?: string;
}) {
  const ref = useRef<HTMLSpanElement>(null);

  const token = boost?.token ?? null;
  const minMs = Math.max(500, boost?.minMs ?? 1000);
  const minRatio = Math.min(1, Math.max(0.3, (boost?.minRatioPct ?? 50) / 100));

  useEffect(() => {
    const badge = ref.current;
    if (!badge || !token) return;
    const slot = { token };
    const card = badge.closest<HTMLElement>("[data-feed-card], [data-audio-key], article") ??
      badge;
    let dwell: number | null = null;
    let since = 0;
    let ratio = 0;
    let counted = false;
    const stop = () => {
      if (dwell !== null) window.clearTimeout(dwell);
      dwell = null;
      if (counted && since) {
        const ms = Date.now() - since;
        if (ms > minMs + 500) trackBoost(slot, "dwell", { ms: Math.min(ms, 120_000), r: ratio });
      }
      since = 0;
    };
    const io = new IntersectionObserver(
      ([entry]) => {
        ratio = Math.round((entry?.intersectionRatio ?? 0) * 100);
        const visible = (entry?.intersectionRatio ?? 0) >= minRatio;
        if (visible && dwell === null && !since) {
          since = Date.now();
          dwell = window.setTimeout(() => {
            counted = true;
            trackBoost(slot, "impression", { ms: Date.now() - since, r: ratio });
          }, minMs);
        } else if (!visible && since) {
          stop();
        }
      },
      { threshold: [0, 0.3, 0.5, 0.75, 1] },
    );
    io.observe(card);
    const onClick = () => trackBoost(slot, "click");
    card.addEventListener("click", onClick, { capture: true });
    return () => {
      io.disconnect();
      stop();
      card.removeEventListener("click", onClick, { capture: true });
    };
  }, [productId, token, minMs, minRatio]);

  return (
    <span
      ref={ref}
      title="Produit mis en avant par le vendeur (ShipBoost)"
      className={cn(
        "inline-flex items-center gap-1 rounded-full bg-amber-400/95 px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wide text-black shadow-sm",
        className,
      )}
    >
      <Zap className="size-2.5 fill-black" strokeWidth={2.6} />
      Sponsorisé
    </span>
  );
}
