"use client";

/**
 * Retour par geste : un doigt posé au bord gauche qui glisse vers la droite
 * fait exactement ce que fait le bouton Retour (`goBack`). La page suit un peu
 * le doigt, une pastille montre quand lever le doigt suffit.
 *
 * Le navigateur a parfois son propre geste :
 * - Android avec navigation par gestes : le système prend le doigt
 *   (`touchcancel`) et déclenche le Retour du navigateur, qui passe aussi par
 *   `goBack` ; il n'y a donc jamais deux retours.
 * - iPhone et iPad : Safari garde le sien quand il fait la même chose que nous.
 */
import { ChevronLeft } from "lucide-react";
import { useEffect, useRef } from "react";
import { useBackNav } from "@/components/back-nav-context";
import { sameStep, type BackStep } from "@/lib/nav/back-levels";
import { previousPage, type HistoryEntry } from "@/lib/nav/history";
import {
  pageShift,
  readDirection,
  shouldGoBack,
  startsAtEdge,
  swipeProgress,
} from "@/lib/nav/swipe-rules";

/** Zones où glisser a déjà un sens. `data-no-swipe-back` : à la demande. */
const OWN_GESTURE =
  "input, textarea, select, [contenteditable='true'], [role='slider'], [data-slot='slider'], canvas, .leaflet-container, [data-no-swipe-back]";
const TAPPABLE = "a, button, label, summary, [role='button'], [role='tab'], [role='option']";

type Gesture = {
  id: number;
  x: number;
  y: number;
  dx: number;
  /** Derniers points, pour la vitesse finale. */
  trail: { x: number; at: number }[];
  swiping: boolean;
  /** Ce que « Retour » faisait au début : si cela change, le geste est abandonné. */
  step: BackStep;
  href: string;
};

function isApple() {
  const { userAgent, maxTouchPoints } = navigator;
  return /iP(hone|ad|od)/.test(userAgent) || (userAgent.includes("Macintosh") && maxTouchPoints > 1);
}

/** Un parent défile à l'horizontale et n'est pas à son début : à lui le geste. */
function scrollsSideways(target: Element) {
  for (let node: Element | null = target; node && node !== document.body; node = node.parentElement) {
    if (node.scrollLeft <= 1 || node.scrollWidth <= node.clientWidth + 2) continue;
    if (/(auto|scroll)/.test(getComputedStyle(node).overflowX)) return true;
  }
  return false;
}

function hasPreviousPage() {
  const api = (window as Window & {
    navigation?: { currentEntry: HistoryEntry | null; entries?: () => HistoryEntry[] };
  }).navigation;
  if (typeof api?.entries !== "function") return window.history.length > 1;
  return previousPage(api.entries(), api.currentEntry?.index ?? 0) !== null;
}

/** « Publier » : l'onglet est l'écran de choix ; un formulaire (`?mode=`) est une page. */
function inPublishForm() {
  return window.location.pathname === "/publish" && window.location.search.includes("mode=");
}

/** `atRoot` : onglet principal, sans bouton Retour. Le geste n'y quitte rien. */
export function SwipeBack({ atRoot }: { atRoot: boolean }) {
  const nav = useBackNav();
  const pill = useRef<HTMLDivElement>(null);
  const goBack = nav?.goBack;
  const levels = nav?.levels;

  useEffect(() => {
    if (!goBack || !levels) return;
    const apple = isApple();
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)");
    let gesture: Gesture | null = null;
    let moved: HTMLElement | null = null;
    let touched: Element | null = null;

    const draw = (dx: number) => {
      const progress = swipeProgress(dx);
      if (pill.current) {
        pill.current.style.opacity = String(Math.min(1, progress * 1.6));
        pill.current.style.transform = `translate3d(${progress * 58 - 46}px,-50%,0) scale(${0.8 + progress * 0.2})`;
        pill.current.dataset.ready = progress >= 1 ? "1" : "0";
      }
      if (moved) moved.style.transform = `translate3d(${pageShift(dx)}px,0,0)`;
    };
    const reset = (back: boolean) => {
      gesture = null;
      if (pill.current) {
        pill.current.style.transition = "transform 180ms ease-out, opacity 180ms ease-out";
        pill.current.style.opacity = "0";
        pill.current.style.transform = "translate3d(-46px,-50%,0) scale(0.8)";
      }
      const page = moved;
      moved = null;
      if (!page) return;
      page.style.transition = "transform 180ms ease-out";
      page.style.transform = "";
      window.setTimeout(() => {
        page.style.transition = "";
      }, 200);
      if (back && !calm.matches) {
        // La page retrouvée arrive de la gauche.
        page.classList.remove("swipe-back-in");
        void page.offsetWidth;
        page.classList.add("swipe-back-in");
        window.setTimeout(() => page.classList.remove("swipe-back-in"), 260);
      }
    };

    // Élément touché retiré pendant le geste (fin d'un chargement) : le navigateur
    // lui envoie encore le doigt, mais plus rien n'arrive au document.
    const onLost = (event: Event) => {
      if (event.currentTarget instanceof Node && document.contains(event.currentTarget)) return;
      if (event.type === "touchmove") onMove(event as TouchEvent);
      else if (event.type === "touchend") onEnd(event as TouchEvent);
      else onCancel();
    };
    const follow = (target: Element | null) => {
      for (const type of ["touchmove", "touchend", "touchcancel"]) {
        touched?.removeEventListener(type, onLost);
        target?.addEventListener(type, onLost, { passive: false });
      }
      touched = target;
    };

    const onStart = (event: TouchEvent) => {
      if (gesture) {
        reset(false); // un deuxième doigt : zoom, pas un retour
        return;
      }
      const touch = event.touches[0];
      if (event.touches.length !== 1 || !touch) return;
      const target = event.target instanceof Element ? event.target : null;
      if (!target) return;
      const shell = document.querySelector(".app-shell")?.getBoundingClientRect();
      if (!startsAtEdge(touch.clientX, levels.top() ? 0 : (shell?.left ?? 0))) return;
      const next = levels.next();
      if (atRoot && next.kind === "leave" && !inPublishForm()) return;
      if (target.closest(OWN_GESTURE) || scrollsSideways(target)) return;
      if (apple) {
        const state = levels.pageState();
        // Safari revient lui-même d'une page : lui laisser son geste.
        if (next.kind === "leave" && !state.dirty && !state.busy && hasPreviousPage()) return;
        if (event.cancelable && !target.closest(TAPPABLE)) event.preventDefault();
      }
      gesture = {
        id: touch.identifier,
        x: touch.clientX,
        y: touch.clientY,
        dx: 0,
        trail: [{ x: touch.clientX, at: event.timeStamp }],
        swiping: false,
        step: next,
        href: window.location.href,
      };
      follow(target);
    };

    const onMove = (event: TouchEvent) => {
      if (!gesture) return;
      const touch = Array.from(event.touches).find((item) => item.identifier === gesture?.id);
      if (!touch) return;
      const dx = touch.clientX - gesture.x;
      if (!gesture.swiping) {
        const direction = readDirection(dx, touch.clientY - gesture.y);
        if (direction === "wait") return;
        // Défilement vertical, retour vers la gauche, ou déjà pris par le navigateur.
        if (direction === "other" || !event.cancelable) {
          gesture = null;
          return;
        }
        gesture.swiping = true;
        moved = levels.top() || calm.matches ? null : document.querySelector<HTMLElement>(".app-page");
        if (moved) moved.style.transition = "none";
        if (pill.current) pill.current.style.transition = "none";
      }
      if (event.cancelable) event.preventDefault();
      event.stopPropagation(); // ni carrousel ni « tirer pour rafraîchir » en même temps
      gesture.dx = dx;
      gesture.trail = [...gesture.trail.slice(-4), { x: touch.clientX, at: event.timeStamp }];
      draw(dx);
    };

    const onEnd = (event: TouchEvent) => {
      if (!gesture) return;
      const { swiping, dx, trail, step, href } = gesture;
      if (!swiping) {
        gesture = null;
        return;
      }
      if (event.cancelable) event.preventDefault(); // pas de clic sous le doigt
      const first = trail[0];
      const last = trail[trail.length - 1];
      const speed = (last.x - first.x) / Math.max(1, last.at - first.at);
      const still = event.timeStamp - last.at > 120; // doigt immobile avant de lever
      const same = sameStep(step, levels.next()) && href === window.location.href;
      const back = same && shouldGoBack(dx, still ? 0 : speed);
      const page = back && !levels.top();
      reset(page);
      if (back) goBack();
    };
    const onCancel = () => {
      if (gesture) reset(false);
    };

    document.addEventListener("touchstart", onStart, { capture: true, passive: !apple });
    document.addEventListener("touchmove", onMove, { capture: true, passive: false });
    document.addEventListener("touchend", onEnd, { capture: true, passive: false });
    document.addEventListener("touchcancel", onCancel, { capture: true });
    return () => {
      onCancel();
      follow(null);
      document.removeEventListener("touchstart", onStart, { capture: true });
      document.removeEventListener("touchmove", onMove, { capture: true });
      document.removeEventListener("touchend", onEnd, { capture: true });
      document.removeEventListener("touchcancel", onCancel, { capture: true });
    };
  }, [atRoot, goBack, levels]);

  return (
    <div ref={pill} aria-hidden className="swipe-back-pill">
      <ChevronLeft className="size-6" />
    </div>
  );
}
