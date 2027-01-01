"use client";

import { type RefObject, useCallback, useRef } from "react";

import { useWheelPaging } from "@/hooks/use-wheel-paging";

/** Durée d'un défilement animé : au-delà, la position affichée fait foi. */
const SETTLE_MS = 700;

/**
 * Mur « Pour toi » : un geste de molette avance d'une rangée, jamais entre deux.
 * Deux cartes (tablette, Fold ouvert, ordinateur) : c'est `.app-main` qui défile,
 * sous la barre fixe (globals.css). Une carte (fenêtre étroite) : la liste.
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

  const getList = useCallback(() => listRef.current, [listRef]);
  const canPage = useCallback(() => Boolean(listRef.current), [listRef]);

  const onStep = useCallback(
    (direction: 1 | -1) => {
      const list = listRef.current;
      // Deux cartes côte à côte : la zone entière défile ; sinon la liste.
      const scroller =
        list && getComputedStyle(list).display === "grid" ? getScroller() : list;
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

  useWheelPaging(getScroller, canPage, onStep, enabled, getList);
}
