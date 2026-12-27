/**
 * Règles du « retour par geste » : un doigt posé au bord gauche qui glisse vers
 * la droite. Fonctions pures, identiques dans l'app (`src/nav/swipe-rules.ts`).
 */
export const SWIPE_BACK = {
  /** Zone de départ, depuis le bord gauche de l'écran (px). */
  edge: 32,
  /** Mouvement avant de savoir si c'est un retour ou un défilement (px). */
  lock: 10,
  /** Trajet qui suffit, même lent (px). */
  distance: 84,
  /** Geste vif : trajet plus court accepté… */
  flickDistance: 32,
  /** … à partir de cette vitesse (px par ms). */
  flickSpeed: 0.45,
  /** Après un retour, les suivants sont ignorés pendant ce temps (ms). */
  pause: 350,
} as const;

/** Le doigt part-il de la zone du bord ? `left` : bord gauche de l'app à l'écran. */
export function startsAtEdge(x: number, left = 0, edge: number = SWIPE_BACK.edge) {
  return x >= left && x - left <= edge;
}

/**
 * Premiers pixels : retour (« swipe »), autre geste (« other », abandonné
 * jusqu'au prochain toucher) ou trop tôt pour le dire (« wait »).
 */
export function readDirection(dx: number, dy: number): "wait" | "swipe" | "other" {
  const x = Math.abs(dx);
  const y = Math.abs(dy);
  if (x < SWIPE_BACK.lock && y < SWIPE_BACK.lock) return "wait";
  return dx > 0 && x > y * 1.4 ? "swipe" : "other";
}

/** Au lever du doigt : faut-il revenir ? `speed` : vitesse finale vers la droite. */
export function shouldGoBack(dx: number, speed: number) {
  if (speed < -0.1) return false; // le doigt repartait en arrière : annulé
  return dx >= SWIPE_BACK.distance || (dx >= SWIPE_BACK.flickDistance && speed >= SWIPE_BACK.flickSpeed);
}

/** Avancement de 0 à 1 : à 1, lever le doigt fait revenir. */
export function swipeProgress(dx: number) {
  return Math.max(0, Math.min(1, dx / SWIPE_BACK.distance));
}

/** Décalage de la page : elle suit le doigt en résistant, 28 px au plus. */
export function pageShift(dx: number) {
  const max = 28;
  return dx <= 0 ? 0 : max * (1 - Math.exp(-dx / 90));
}
