/**
 * Motion côté web (port de Kuetu Shop mobile `src/animations/`).
 * Les animations elles-mêmes sont en CSS (`.ss-*` dans globals.css) et se
 * coupent seules avec `prefers-reduced-motion`.
 */

/** Durées et cascade, mêmes valeurs que `motion.tokens.ts` mobile. */
export const MOTION = {
  fast: 160,
  normal: 240,
  successHoldMs: 1400,
  stagger: { step: 40, max: 8, maxDelay: 320 },
} as const;

export function prefersReducedMotion() {
  return (
    typeof window !== "undefined" &&
    Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches)
  );
}

/** Délai de cascade pour l'élément `index` (0 au-delà des 8 premiers). */
export function staggerDelay(index: number) {
  if (index >= MOTION.stagger.max) return 0;
  return Math.min(index * MOTION.stagger.step, MOTION.stagger.maxDelay);
}

type HapticKind = "tap" | "select" | "success" | "error";

const PATTERNS: Record<HapticKind, number | number[]> = {
  tap: 8,
  select: 6,
  success: [10, 40, 14],
  error: [24, 50, 24],
};

/**
 * Retour tactile léger (Android / Chrome mobile). Sans effet sur iOS
 * Safari et sur ordinateur ; jamais si les animations sont réduites.
 */
export function haptic(kind: HapticKind = "tap") {
  if (typeof navigator === "undefined" || typeof navigator.vibrate !== "function") return;
  if (prefersReducedMotion()) return;
  try {
    navigator.vibrate(PATTERNS[kind]);
  } catch {
    /* refusé par le navigateur */
  }
}
