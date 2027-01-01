"use client";

import { type MouseEvent, type ReactNode, useEffect, useRef } from "react";

import { cn } from "@/lib/utils";

/** Mêmes délais que l'app (`FeedScreen.tsx`). */
const DOUBLE_TAP_MS = 350;
/** Après un « J'aime », les appuis suivants continuent la rafale. */
const LIKE_COMBO_MS = 600;

/**
 * Texte d'une carte du mur, comme dans l'application : double appui « J'aime »,
 * appui simple sur la description pour la déplier. Les liens et boutons gardent
 * leur action.
 */
export function FeedTapZone({
  className,
  onDoubleTap,
  children,
}: {
  className?: string;
  onDoubleTap: (point: { x: number; y: number }) => void;
  children: ReactNode;
}) {
  const last = useRef({ at: -Infinity, comboUntil: 0 });
  const single = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(single.current), []);

  function onClick(event: MouseEvent<HTMLDivElement>) {
    const target = event.target as Element;
    if (target.closest("a, button")) return;
    const now = event.timeStamp;
    window.clearTimeout(single.current);
    if (now < last.current.comboUntil || now - last.current.at <= DOUBLE_TAP_MS) {
      last.current = { at: now, comboUntil: now + LIKE_COMBO_MS };
      onDoubleTap({ x: event.clientX, y: event.clientY });
      return;
    }
    last.current = { at: now, comboUntil: 0 };
    const caption = target.closest("[data-caption]");
    if (!caption) return;
    single.current = window.setTimeout(() => caption.toggleAttribute("data-open"), DOUBLE_TAP_MS);
  }

  return (
    <div className={cn("select-none", className)} onClick={onClick}>
      {children}
    </div>
  );
}
