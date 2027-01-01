"use client";

import { type RefObject, useCallback, useRef } from "react";

import { useWheelPaging } from "@/hooks/use-wheel-paging";

/** Durée d'un défilement animé : au-delà, la position affichée fait foi. */
const SETTLE_MS = 700;

/**
 * Mur « Pour toi » à deux cartes (tablette, Fold ouvert, ordinateur) : une
 * rangée occupe la zone visible de `.app-main` sous la barre fixe (voir
 * globals.css), et un geste de molette avance d'une rangée, jamais entre deux.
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
      const cards = list?.querySelectorAll<HTMLElement>(":scope > .feed-snap-item");
      const first = cards?.[0];
      const end = cards?.[cards.length - 1];
      if (!scroller || !list || !first || !end) return;
      // Pas d'une rangée : la carte et l'espace qui la suit, au pixel exact (un
      // écran à 125 % donne des fractions). La barre fixe ne compte pas.
      const page =
        first.getBoundingClientRect().height + (Number.parseFloat(getComputedStyle(list).rowGap) || 0);
      if (page <= 0) return;
      const now = performance.now();
      const from =
        now - goal.current.at < SETTLE_MS
          ? goal.current.row
          : Math.round(scroller.scrollTop / page);
      // Dernière rangée de cartes : la ligne « … » de chargement ne compte pas.
      const last = Math.max(0, Math.round((end.offsetTop - first.offsetTop) / page));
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
