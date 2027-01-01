"use client";

import { type RefObject, useCallback, useRef } from "react";

import { useWheelPaging } from "@/hooks/use-wheel-paging";

/** Durée d'un défilement animé : au-delà, la position affichée fait foi. */
const SETTLE_MS = 700;

/**
 * Mur « Pour toi » à deux cartes (tablette, Fold ouvert, ordinateur) : une
 * rangée occupe exactement la zone visible de `.app-main` (voir globals.css),
 * et un geste de molette avance d'une rangée, jamais entre deux.
 */
export function useFeedRowPaging(
  listRef: RefObject<HTMLElement | null>,
  enabled: boolean,
) {
  const goal = useRef({ row: 0, at: 0 });

  const getScroller = useCallback(() => {
    const main = listRef.current?.closest(".app-main");
    return main instanceof HTMLElement ? main : null;
  }, [listRef]);

  // Téléphone : c'est la liste qui défile, une carte à la fois.
  const canPage = useCallback(() => {
    const list = listRef.current;
    return Boolean(list && getComputedStyle(list).display === "grid");
  }, [listRef]);

  const onStep = useCallback(
    (direction: 1 | -1) => {
      const scroller = getScroller();
      const list = listRef.current;
      // Hauteur exacte (un écran à 125 % donne des fractions de pixel).
      const page = scroller?.getBoundingClientRect().height ?? 0;
      if (!scroller || !list || page <= 0) return;
      const now = performance.now();
      const from =
        now - goal.current.at < SETTLE_MS
          ? goal.current.row
          : Math.round(scroller.scrollTop / page);
      // La ligne « … » de chargement, sous la dernière rangée, ne compte pas.
      const last = Math.max(0, Math.floor((list.offsetHeight + 1) / page) - 1);
      const row = Math.max(0, Math.min(last, from + direction));
      goal.current = { row, at: now };
      scroller.scrollTo({
        top: row * page,
        behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
          ? "auto"
          : "smooth",
      });
    },
    [getScroller, listRef],
  );

  useWheelPaging(getScroller, canPage, onStep, enabled);
}
