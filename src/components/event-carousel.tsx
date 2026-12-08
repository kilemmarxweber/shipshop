"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { Children, useCallback, useEffect, useRef, useState, type ReactNode } from "react";

/** Temps d'affichage d'une carte avant de passer à la suivante. */
const AUTO_DELAY_MS = 4000;
/** Pause après un swipe / toucher avant de relancer le défilement. */
const RESUME_AFTER_TOUCH_MS = 2500;

/**
 * Carrousel « Concerts & billets » (port de `DiscoverEventCarousel` mobile) :
 * - défile tout seul en boucle (dernière carte → retour à la première) ;
 * - s'arrête au survol, au toucher ou pendant un swipe, et repart ensuite ;
 * - flèches gauche / droite ;
 * - à l'arrêt quand l'onglet est masqué ou si « réduire les animations » est actif.
 */
export function EventCarousel({ children }: { children: ReactNode }) {
  const items = Children.toArray(children);
  const count = items.length;
  const scrollRef = useRef<HTMLDivElement>(null);
  const indexRef = useRef(0);
  const resumeTimer = useRef<number | null>(null);
  const [hovered, setHovered] = useState(false);
  const [touching, setTouching] = useState(false);
  const [hidden, setHidden] = useState(false);
  const [reduced, setReduced] = useState(false);

  useEffect(() => {
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => setReduced(media.matches);
    sync();
    media.addEventListener("change", sync);
    const onVisibility = () => setHidden(document.visibilityState === "hidden");
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      media.removeEventListener("change", sync);
      document.removeEventListener("visibilitychange", onVisibility);
      if (resumeTimer.current) window.clearTimeout(resumeTimer.current);
    };
  }, []);

  const goTo = useCallback(
    (target: number, smooth = true) => {
      const el = scrollRef.current;
      if (!el || !count) return;
      const next = ((target % count) + count) % count;
      indexRef.current = next;
      const card = el.children[next] as HTMLElement | undefined;
      const first = el.children[0] as HTMLElement | undefined;
      if (!card || !first) return;
      el.scrollTo({
        left: card.offsetLeft - first.offsetLeft,
        behavior: smooth ? "smooth" : "auto",
      });
    },
    [count],
  );

  const paused = hidden || reduced || hovered || touching || count < 2;

  // Boucle automatique : le minuteur repart de zéro à chaque reprise.
  useEffect(() => {
    if (paused) return;
    const timer = window.setInterval(() => goTo(indexRef.current + 1), AUTO_DELAY_MS);
    return () => window.clearInterval(timer);
  }, [paused, goTo]);

  // La liste a changé : rester dans les bornes.
  useEffect(() => {
    if (indexRef.current >= count) goTo(0, false);
  }, [count, goTo]);

  function holdTouch() {
    if (resumeTimer.current) window.clearTimeout(resumeTimer.current);
    resumeTimer.current = null;
    setTouching(true);
  }

  function releaseTouch() {
    if (resumeTimer.current) window.clearTimeout(resumeTimer.current);
    resumeTimer.current = window.setTimeout(() => {
      resumeTimer.current = null;
      setTouching(false);
    }, RESUME_AFTER_TOUCH_MS);
  }

  // Swipe manuel : on resynchronise l'index sur la carte la plus proche.
  function syncIndex() {
    const el = scrollRef.current;
    if (!el) return;
    const left = el.scrollLeft;
    const origin = (el.children[0] as HTMLElement | undefined)?.offsetLeft ?? 0;
    let best = 0;
    let bestDist = Infinity;
    Array.from(el.children).forEach((child, i) => {
      const dist = Math.abs((child as HTMLElement).offsetLeft - origin - left);
      if (dist < bestDist) {
        bestDist = dist;
        best = i;
      }
    });
    indexRef.current = best;
  }

  return (
    <div
      className="group relative"
      onPointerEnter={(event) => {
        if (event.pointerType === "mouse") setHovered(true);
      }}
      onPointerLeave={(event) => {
        if (event.pointerType === "mouse") setHovered(false);
      }}
      onTouchStart={holdTouch}
      onTouchEnd={releaseTouch}
      onTouchCancel={releaseTouch}
    >
      <div
        ref={scrollRef}
        onScroll={syncIndex}
        className="flex snap-x snap-mandatory gap-2.5 overflow-x-auto overscroll-x-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden [&>*]:snap-start"
      >
        {items}
      </div>
      {count > 1 ? (
        <>
          <button
            type="button"
            aria-label="Événement précédent"
            onClick={() => goTo(indexRef.current - 1)}
            className="absolute top-1/2 left-1.5 grid size-9 -translate-y-1/2 place-items-center rounded-full border border-white/20 bg-black/55 text-white opacity-0 transition group-hover:opacity-100 focus-visible:opacity-100"
          >
            <ChevronLeft className="size-5" />
          </button>
          <button
            type="button"
            aria-label="Événement suivant"
            onClick={() => goTo(indexRef.current + 1)}
            className="absolute top-1/2 right-1.5 grid size-9 -translate-y-1/2 place-items-center rounded-full border border-white/20 bg-black/55 text-white opacity-0 transition group-hover:opacity-100 focus-visible:opacity-100"
          >
            <ChevronRight className="size-5" />
          </button>
        </>
      ) : null}
    </div>
  );
}
