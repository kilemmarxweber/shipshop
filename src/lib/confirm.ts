/**
 * Question posée avant d'annuler, de supprimer ou de retirer quelque chose.
 * `ConfirmHost`, monté une fois à la racine, l'affiche.
 */
export type ConfirmInput = {
  title: string;
  description?: string;
  /** Bouton qui fait l'action : « Supprimer », « Annuler la demande »… */
  confirmLabel?: string;
  /** Bouton qui ne fait rien. « Retour » : « Annuler » serait ambigu. */
  cancelLabel?: string;
  destructive?: boolean;
};

export type ConfirmAsk = ConfirmInput & { id: number; resolve: (ok: boolean) => void };

let current: ConfirmAsk | null = null;
let serial = 0;
const listeners = new Set<() => void>();

function set(next: ConfirmAsk | null) {
  current = next;
  listeners.forEach((listener) => listener());
}

export const confirmStore = {
  get: () => current,
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
  answer(ok: boolean) {
    const ask = current;
    set(null);
    ask?.resolve(ok);
  },
};

/** Vrai si la personne confirme. Une nouvelle question annule la précédente. */
export function askConfirm(input: ConfirmInput) {
  return new Promise<boolean>((resolve) => {
    current?.resolve(false);
    serial += 1;
    set({ ...input, id: serial, resolve });
  });
}
