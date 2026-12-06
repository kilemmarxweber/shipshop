"use client";

import { Zap } from "lucide-react";
import { useEffect, useRef } from "react";
import { cn } from "@/lib/utils";

/* ---------------- Suivi ShipBoost (vues / clics) ---------------- */

type BoostEvent = { productId: string; kind: "view" | "click" };

const SEEN_KEY = "shipboost:seen";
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

/** Une vue et un clic au plus par produit et par session. */
export function trackBoost(productId: string, kind: BoostEvent["kind"]) {
  if (typeof window === "undefined") return;
  const key = `${kind}:${productId}`;
  const set = seenSet();
  if (set.has(key)) return;
  set.add(key);
  try {
    sessionStorage.setItem(SEEN_KEY, JSON.stringify([...set].slice(-400)));
  } catch {
    /* quota */
  }
  queue.push({ productId, kind });
  if (kind === "click") flush();
  else if (!timer) timer = window.setTimeout(flush, 4000);
}

if (typeof window !== "undefined") {
  window.addEventListener("pagehide", flush);
}

/* ---------------- Badge ---------------- */

/**
 * Badge « Sponsorisé » d'un produit ShipBoost. Compte une vue quand la carte
 * reste visible ≥ 1 s (≥ 50 %), et un clic sur la carte qui le contient.
 */
export function SponsoredMark({
  productId,
  className,
}: {
  productId: string;
  className?: string;
}) {
  const ref = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const badge = ref.current;
    if (!badge) return;
    const card = badge.closest<HTMLElement>("[data-feed-card], [data-audio-key], article") ??
      badge;
    let dwell: number | null = null;
    const io = new IntersectionObserver(
      ([entry]) => {
        const visible = (entry?.intersectionRatio ?? 0) >= 0.5;
        if (visible && dwell === null) {
          dwell = window.setTimeout(() => trackBoost(productId, "view"), 1000);
        } else if (!visible && dwell !== null) {
          window.clearTimeout(dwell);
          dwell = null;
        }
      },
      { threshold: [0, 0.5, 1] },
    );
    io.observe(card);
    const onClick = () => trackBoost(productId, "click");
    card.addEventListener("click", onClick, { capture: true });
    return () => {
      io.disconnect();
      if (dwell !== null) window.clearTimeout(dwell);
      card.removeEventListener("click", onClick, { capture: true });
    };
  }, [productId]);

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
