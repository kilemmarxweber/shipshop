"use client";

/**
 * Retour, une seule porte pour tout le site : le bouton Retour, le geste depuis
 * le bord gauche (`SwipeBack`) et le Retour du navigateur (bouton, pavé tactile,
 * Alt + ←, geste Android) passent par `goBack()`.
 *
 * Dans l'ordre : fermer la dernière fenêtre ouverte, revenir à l'étape d'avant
 * dans la page, revenir à la page précédente de l'app, sinon aller à la page de
 * secours. Une saisie non enregistrée est confirmée, un paiement en cours n'est
 * jamais interrompu.
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { usePathname, useRouter } from "next/navigation";
import { toast } from "sonner";
import { defaultBackFallback } from "@/lib/back-fallback";
import { askConfirm, confirmStore } from "@/lib/confirm";
import {
  createBackLevels,
  type BackLevels,
  type LeaveState,
} from "@/lib/nav/back-levels";
import { previousPage, type HistoryEntry } from "@/lib/nav/history";
import { SWIPE_BACK } from "@/lib/nav/swipe-rules";

const STACK_KEY = "chipshop.navStack";

/** Navigation API (Chrome, Edge, Firefox, Safari récents), absente des types TypeScript. */
type BrowserNavigation = EventTarget & {
  currentEntry: HistoryEntry | null;
  entries: () => HistoryEntry[];
  traverseTo: (key: string) => { committed: Promise<unknown>; finished: Promise<unknown> };
};
type BrowserNavigateEvent = Event & {
  navigationType: "push" | "replace" | "reload" | "traverse";
  destination: { index: number };
};

function browserNavigation(): BrowserNavigation | null {
  if (typeof window === "undefined") return null;
  const api = (window as Window & { navigation?: BrowserNavigation }).navigation;
  return typeof api?.entries === "function" ? api : null;
}

type BackNavContextValue = {
  levels: BackLevels;
  /** Revient d'un niveau. `fallback` : page de secours sans historique. */
  goBack: (fallback?: string) => void;
  /** Quitte la page sans question : saisie enregistrée ou élément supprimé. */
  leave: (fallback?: string) => void;
};

const BackNavContext = createContext<BackNavContextValue | null>(null);

function readStack(): string[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = sessionStorage.getItem(STACK_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed)
      ? parsed.filter((x): x is string => typeof x === "string")
      : [];
  } catch {
    return [];
  }
}

function writeStack(stack: string[]) {
  if (typeof window === "undefined") return;
  try {
    sessionStorage.setItem(STACK_KEY, JSON.stringify(stack.slice(-40)));
  } catch {
    /* private mode / quota */
  }
}

/**
 * Anciens navigateurs, sans Navigation API : pile des chemins visités, gardée
 * pour l'onglet.
 */
function usePathStack(pathname: string | null) {
  const lastPath = useRef<string | null>(null);
  const popStatePending = useRef(false);

  useEffect(() => {
    if (browserNavigation()) return;
    const onPopState = () => {
      popStatePending.current = true;
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  useEffect(() => {
    if (!pathname || browserNavigation() || lastPath.current === pathname) return;
    const first = lastPath.current === null;
    const fromPopState = popStatePending.current;
    popStatePending.current = false;
    lastPath.current = pathname;
    const stack = readStack();
    if (stack[stack.length - 1] === pathname) return; // déjà dépilé par goBack
    const earlier = stack.lastIndexOf(pathname);
    if (first) writeStack([pathname]);
    else if (fromPopState) writeStack(earlier >= 0 ? stack.slice(0, earlier + 1) : [pathname]);
    else writeStack([...stack, pathname]);
  }, [pathname]);

  return useCallback(() => {
    const stack = readStack();
    if (stack.length < 2) return null;
    writeStack(stack.slice(0, -1));
    return stack[stack.length - 2] ?? null;
  }, []);
}

/** Question commune à toutes les saisies non enregistrées. */
export function askLeave() {
  return askConfirm({
    title: "Quitter sans enregistrer ?",
    description: "Tes modifications ne sont pas enregistrées. Si tu quittes, elles seront perdues.",
    confirmLabel: "Quitter",
    cancelLabel: "Rester",
  });
}

export function sayBusy() {
  toast.message("Opération en cours, patiente un instant…", { id: "back-busy" });
}

export function BackNavProvider({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [levels] = useState(() => createBackLevels(Date.now, SWIPE_BACK.pause));
  const popPath = usePathStack(pathname);
  /** Retour déjà décidé : le navigateur ne doit pas le redemander. */
  const leaving = useRef(false);

  const leavePage = useCallback(
    (fallback: string) => {
      const api = browserNavigation();
      const target = api ? previousPage(api.entries(), api.currentEntry?.index ?? 0) : null;
      leaving.current = true;
      window.setTimeout(() => {
        leaving.current = false;
      }, 1000);
      if (target?.kind === "history") {
        if (target.steps === 1) router.back();
        else {
          const jump = api?.traverseTo(target.key);
          jump?.committed.catch(() => undefined);
          jump?.finished.catch(() => undefined);
        }
        return;
      }
      if (target) {
        router.replace(target.href);
        return;
      }
      const previous = api ? null : popPath();
      if (previous) router.push(previous);
      // `replace` : la page quittée ne revient pas au retour suivant.
      else router.replace(fallback);
    },
    [popPath, router],
  );

  const leave = useCallback(
    (fallback?: string) => {
      const step = levels.next();
      const own = step.kind === "leave" ? step.fallback : undefined;
      leavePage(fallback ?? own ?? defaultBackFallback(pathname || "/"));
    },
    [levels, leavePage, pathname],
  );

  const goBack = useCallback(
    (fallback?: string) => {
      if (!levels.take()) return;
      const step = levels.next();
      if (step.kind === "level") {
        step.level.close();
        return;
      }
      const state = levels.pageState();
      if (state.busy) {
        sayBusy();
        return;
      }
      if (step.kind === "page") {
        step.onBack();
        return;
      }
      const to = fallback ?? step.fallback ?? defaultBackFallback(pathname || "/");
      if (!state.dirty) {
        leavePage(to);
        return;
      }
      void askLeave().then((ok) => {
        if (ok) leavePage(to);
      });
    },
    [levels, leavePage, pathname],
  );

  // « Voulez-vous vraiment… ? » passe devant tout le reste : Retour répond non.
  useEffect(() => {
    let drop: (() => void) | null = null;
    const sync = () => {
      drop?.();
      drop = confirmStore.get() ? levels.openLevel({ close: () => confirmStore.answer(false) }) : null;
    };
    sync();
    const stop = confirmStore.subscribe(sync);
    return () => {
      stop();
      drop?.();
    };
  }, [levels]);

  // Retour du navigateur : même ordre que le bouton Retour. Le navigateur ne
  // permet de le retenir qu'après une action de la personne sur la page.
  useEffect(() => {
    const api = browserNavigation();
    if (!api) return;
    const onNavigate = (raw: Event) => {
      const event = raw as BrowserNavigateEvent;
      if (event.navigationType !== "traverse" || !event.cancelable || leaving.current) return;
      if (event.destination.index >= (api.currentEntry?.index ?? 0)) return; // vers l'avant
      const state = levels.pageState();
      if (levels.next().kind === "leave" && !state.dirty && !state.busy) return;
      event.preventDefault();
      goBack();
    };
    api.addEventListener("navigate", onNavigate);
    return () => api.removeEventListener("navigate", onNavigate);
  }, [goBack, levels]);

  // Lien touché, onglet fermé ou page rechargée avec une saisie en cours.
  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0) return;
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const link = event.target instanceof Element ? event.target.closest("a[href]") : null;
      if (!(link instanceof HTMLAnchorElement) || (link.target && link.target !== "_self")) return;
      if (link.origin !== window.location.origin || link.hasAttribute("download")) return;
      if (link.pathname === window.location.pathname) return;
      const state = levels.pageState();
      if (!state.dirty && !state.busy) return;
      event.preventDefault();
      event.stopPropagation();
      if (state.busy) {
        sayBusy();
        return;
      }
      const href = `${link.pathname}${link.search}${link.hash}`;
      void askLeave().then((ok) => {
        if (ok) router.push(href);
      });
    };
    // Pas pour une opération en cours : payer ouvre la page de l'opérateur.
    const onUnload = (event: BeforeUnloadEvent) => {
      if (levels.pageState().dirty) event.preventDefault();
    };
    document.addEventListener("click", onClick, true);
    window.addEventListener("beforeunload", onUnload);
    return () => {
      document.removeEventListener("click", onClick, true);
      window.removeEventListener("beforeunload", onUnload);
    };
  }, [levels, router]);

  const value = useMemo(() => ({ levels, goBack, leave }), [levels, goBack, leave]);

  return (
    <BackNavContext.Provider value={value}>{children}</BackNavContext.Provider>
  );
}

export function useBackNav() {
  return useContext(BackNavContext);
}

/** Enregistre un retour custom + fallback pour la page courante. */
export function usePageBack(options?: {
  onBack?: () => void;
  fallbackHref?: string;
}) {
  const levels = useBackNav()?.levels;
  const onBack = options?.onBack;
  const fallback = options?.fallbackHref;
  const hasCustomBack = Boolean(onBack);
  const onBackRef = useRef(onBack);
  useEffect(() => {
    onBackRef.current = onBack;
  });

  useEffect(() => {
    if (!levels || (!hasCustomBack && !fallback)) return;
    return levels.setPage({
      onBack: hasCustomBack ? () => onBackRef.current?.() : undefined,
      fallback,
    });
  }, [levels, hasCustomBack, fallback]);
}

/**
 * Saisie ou opération en cours dans la page : `dirty` demande avant de quitter,
 * `busy` (paiement, transfert, retrait, envoi) empêche de quitter.
 */
export function useLeaveGuard(state: LeaveState) {
  const levels = useBackNav()?.levels;
  const ref = useRef(state);
  useEffect(() => {
    ref.current = state;
  });
  const active = Boolean(state.dirty || state.busy);
  useEffect(() => {
    if (!levels || !active) return;
    return levels.guardPage(() => ref.current);
  }, [levels, active]);
}

/**
 * La saisie a-t-elle changé depuis le début ? `key` : fiche modifiée et nombre
 * d'enregistrements ; quand elle change, la saisie du moment devient la base.
 */
export function useChanged(values: unknown, key: string) {
  const text = JSON.stringify(values);
  const [first, setFirst] = useState({ key, text });
  if (first.key !== key) setFirst({ key, text });
  return first.key === key && first.text !== text;
}

/**
 * Fenêtre qui modifie `draft` : ouverte tant qu'il n'est pas nul, et à confirmer
 * dès qu'il diffère de ce qu'il était à l'ouverture.
 */
export function useDraftLevel(draft: unknown, onClose: () => void, busy = false) {
  const text = draft ? JSON.stringify(draft) : null;
  const [first, setFirst] = useState(text);
  if ((text === null) !== (first === null)) setFirst(text);
  return useBackLevel(text !== null, onClose, {
    dirty: text !== null && first !== null && text !== first,
    busy,
  });
}

/**
 * Fenêtre ou sous-écran fait à la main (les `Dialog`, `Sheet` et `FullScreen`
 * n'en ont pas besoin). Rend la fermeture à donner au bouton « Fermer » : elle
 * demande avant de perdre une saisie, comme le geste.
 */
export function useBackLevel(open: boolean, onClose: () => void, state: LeaveState = {}) {
  const levels = useBackNav()?.levels;
  const ref = useRef({ onClose, state });
  useEffect(() => {
    ref.current = { onClose, state };
  });
  const close = useCallback(() => {
    const now = ref.current;
    if (now.state.busy) sayBusy();
    else if (!now.state.dirty) now.onClose();
    else
      void askLeave().then((ok) => {
        if (ok) ref.current.onClose();
      });
  }, []);
  useEffect(() => {
    if (!levels || !open) return;
    return levels.openLevel({ close });
  }, [levels, open, close]);
  return close;
}
