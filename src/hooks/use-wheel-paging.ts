"use client";

import { useEffect, useRef } from "react";

/** Seuil de molette avant de changer de page (px cumulés). */
const STEP_DELTA = 24;
/** Écart entre deux événements au-delà duquel le geste est terminé. */
const QUIET_MS = 300;
/** Après un changement de page, délai avant d'accepter une nouvelle impulsion. */
const MIN_GAP_MS = 380;
/** Une impulsion doit valoir au moins ça (px) pour compter comme nouveau geste. */
const PUSH_DELTA = 18;

/** Un bloc sous le curseur (tableau, liste) défile encore dans ce sens. */
function scrollsInside(
  target: EventTarget | null,
  root: HTMLElement,
  delta: number,
  paged: HTMLElement | null,
) {
  let node = target instanceof Element ? target : null;
  // La liste feuilletée elle-même ne compte pas : c'est elle qu'on avance.
  while (node && node !== root && node !== paged) {
    if (node.scrollHeight > node.clientHeight + 2) {
      const overflow = getComputedStyle(node).overflowY;
      const room =
        delta > 0
          ? node.scrollHeight - node.clientHeight - node.scrollTop
          : node.scrollTop;
      if ((overflow === "auto" || overflow === "scroll") && room > 1) return true;
    }
    node = node.parentElement;
  }
  return false;
}

/**
 * Un geste de molette / trackpad = une seule page (mêmes règles que l'app,
 * `src/use-wheel-paging.ts`). L'inertie du trackpad prolonge le même geste ;
 * chaque cran de molette, ou une nouvelle poussée, compte pour un autre.
 *
 * Quand `canPage` rend `false`, la molette garde son effet normal. Une fenêtre
 * ouverte par-dessus (commentaires…) garde toujours le sien.
 */
export function useWheelPaging(
  getScroller: () => HTMLElement | null,
  canPage: () => boolean,
  onStep: (direction: 1 | -1) => void,
  enabled: boolean,
  getPaged?: () => HTMLElement | null,
) {
  const latest = useRef({ canPage, onStep });
  useEffect(() => {
    latest.current = { canPage, onStep };
  });

  useEffect(() => {
    const scroller = enabled ? getScroller() : null;
    if (!scroller) return;

    let accumulated = 0;
    let previous = 0;
    let lastStepAt = 0;
    let lastEventAt = 0;
    let locked = false;

    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey || !latest.current.canPage()) return; // zoom
      if (event.target instanceof Element && event.target.closest("[role=dialog]")) return;
      if (Math.abs(event.deltaX) > Math.abs(event.deltaY)) return; // carrousel
      if (scrollsInside(event.target, scroller, event.deltaY, getPaged?.() ?? null)) return;
      event.preventDefault();

      const at = event.timeStamp;
      // Molette en lignes (Firefox) : ~16 px par ligne.
      const delta = event.deltaMode === 1 ? event.deltaY * 16 : event.deltaY;
      const size = Math.abs(delta);

      if (at - lastEventAt > QUIET_MS) {
        locked = false;
        accumulated = 0;
        previous = 0;
      }
      lastEventAt = at;

      if (locked) {
        const freshPush = size >= PUSH_DELTA && size >= previous;
        previous = size;
        if (!freshPush || at - lastStepAt < MIN_GAP_MS) return;
        locked = false;
        accumulated = 0;
      }
      previous = size;

      accumulated += delta;
      if (Math.abs(accumulated) < STEP_DELTA) return;
      if (at - lastStepAt < MIN_GAP_MS) return;
      lastStepAt = at;
      locked = true;
      const direction = accumulated > 0 ? 1 : -1;
      accumulated = 0;
      latest.current.onStep(direction);
    };

    scroller.addEventListener("wheel", onWheel, { passive: false });
    return () => scroller.removeEventListener("wheel", onWheel);
  }, [getScroller, getPaged, enabled]);
}
