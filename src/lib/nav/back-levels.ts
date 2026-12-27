/**
 * Niveaux de retour ouverts, du plus ancien au plus récent.
 *
 * « Revenir d'un niveau » ferme le dernier niveau ouvert (fenêtre, tiroir,
 * sous-écran) ; sans niveau, on quitte la page. Le bouton Retour, le geste et
 * le Retour du navigateur ou du téléphone lisent tous cette même pile.
 * Fichier identique dans l'app (`src/nav/back-levels.ts`).
 */
export type LeaveState = {
  /** Saisie non enregistrée : on demande avant de fermer. */
  dirty?: boolean;
  /** Paiement, transfert, envoi en cours : on ne ferme pas. */
  busy?: boolean;
};

export type BackLevel = {
  /** Ferme ce niveau. Une fenêtre demande elle-même avant de se fermer. */
  close: () => void;
  state?: () => LeaveState;
};

export type PageBack = {
  /** Étape précédente dans la page (assistant de publication…). */
  onBack?: () => void;
  /** Page de secours quand il n'y a pas d'historique. */
  fallback?: string;
};

export type BackStep =
  | { kind: "level"; level: BackLevel }
  | { kind: "page"; onBack: () => void }
  | { kind: "leave"; fallback?: string };

/**
 * « Retour » ferait-il encore la même chose ? Faux si une fenêtre s'est ouverte
 * ou fermée entre-temps ; une page qui finit de charger ne change rien.
 */
export function sameStep(before: BackStep, after: BackStep) {
  if (before.kind === "level" || after.kind === "level") {
    return before.kind === "level" && after.kind === "level" && before.level === after.level;
  }
  return before.kind === after.kind;
}

export function createBackLevels(now: () => number = Date.now, pause = 350) {
  const levels: BackLevel[] = [];
  const pages: PageBack[] = [];
  const guards: (() => LeaveState)[] = [];
  const listeners = new Set<() => void>();
  let version = 0;
  let last = Number.NEGATIVE_INFINITY;

  function changed() {
    version += 1;
    listeners.forEach((listener) => listener());
  }
  function track<T>(list: T[], item: T) {
    list.push(item);
    changed();
    return () => {
      const at = list.indexOf(item);
      if (at < 0) return;
      list.splice(at, 1);
      changed();
    };
  }

  return {
    openLevel: (level: BackLevel) => track(levels, level),
    setPage: (page: PageBack) => track(pages, page),
    guardPage: (guard: () => LeaveState) => track(guards, guard),

    /** Dernier niveau ouvert, ou `null`. */
    top: () => levels[levels.length - 1] ?? null,

    /** Ce que « Retour » fera maintenant, sans le faire. */
    next(): BackStep {
      const level = levels[levels.length - 1];
      if (level) return { kind: "level", level };
      const step = pages.findLast((page) => page.onBack)?.onBack;
      if (step) return { kind: "page", onBack: step };
      return { kind: "leave", fallback: pages.findLast((page) => page.fallback)?.fallback };
    },

    /** Saisie ou opération en cours dans la page elle-même. */
    pageState(): LeaveState {
      const states = guards.map((guard) => guard());
      return {
        dirty: states.some((state) => state.dirty),
        busy: states.some((state) => state.busy),
      };
    },

    /** Un seul retour à la fois : faux si un autre vient d'avoir lieu. */
    take() {
      const at = now();
      if (at - last < pause) return false;
      last = at;
      return true;
    },

    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    version: () => version,
  };
}

export type BackLevels = ReturnType<typeof createBackLevels>;
