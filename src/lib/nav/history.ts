/**
 * Page précédente de l'app dans l'historique du navigateur.
 *
 * On lit la Navigation API, qui ne montre que les pages de notre site : on ne
 * peut donc pas sortir de l'app par erreur (retour vers Google, vers la page de
 * paiement d'un opérateur…).
 */
export type HistoryEntry = {
  key: string;
  url: string | null;
  index: number;
  /** Faux : ouverte avant un rechargement, y revenir rechargerait tout. */
  sameDocument: boolean;
};

export type BackTarget =
  | { kind: "history"; steps: number; key: string }
  | { kind: "replace"; href: string };

/** Étapes de passage : on n'y revient pas une fois ailleurs. */
const PASSING = ["/auth/", "/api/", "/onboarding", "/wallet/payment/", "/studio"];

function pathOf(url: string) {
  const { pathname, search } = new URL(url);
  return { pathname, href: `${pathname}${search}` };
}

function passing(pathname: string) {
  return PASSING.some((prefix) => pathname.startsWith(prefix));
}

/** `null` : aucune page précédente dans l'app, aller à la page de secours. */
export function previousPage(entries: HistoryEntry[], currentIndex: number): BackTarget | null {
  const current = entries[currentIndex];
  if (!current?.url) return null;
  const here = pathOf(current.url);
  for (let at = currentIndex - 1; at >= 0; at -= 1) {
    const entry = entries[at];
    if (!entry.url) continue;
    const there = pathOf(entry.url);
    if (there.href === here.href) continue; // même page : aucun niveau franchi
    if (passing(there.pathname) && !passing(here.pathname)) continue;
    return entry.sameDocument
      ? { kind: "history", steps: currentIndex - at, key: entry.key }
      : { kind: "replace", href: there.href };
  }
  return null;
}
