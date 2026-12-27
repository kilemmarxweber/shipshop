"use client";

/**
 * Branche les fenêtres Base UI (`Dialog`, `Sheet`, `FullScreen`) sur le retour
 * commun. Croix, Échap, toucher à côté, geste et Retour du navigateur passent
 * par la même fermeture : elle demande avant de perdre une saisie et refuse
 * pendant une opération (`busy`).
 *
 * Saisie en cours : un champ d'un `<form>` a changé depuis qu'on l'a touché.
 * `dirty` remplace cette lecture ; `data-no-guard` sur le formulaire la coupe
 * (recherche, commentaire…).
 */
import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FocusEvent,
  type ReactNode,
} from "react";
import { askLeave, sayBusy, useBackNav } from "@/components/back-nav-context";
import type { LeaveState } from "@/lib/nav/back-levels";

type RootProps = DialogPrimitive.Root.Props;
export type OverlayRootProps = RootProps & LeaveState;
type Field = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;

const NOT_A_DRAFT = new Set(["password", "search", "file", "hidden", "submit", "button"]);

function isField(node: EventTarget): node is Field {
  return (
    node instanceof HTMLInputElement ||
    node instanceof HTMLTextAreaElement ||
    node instanceof HTMLSelectElement
  );
}

function valueOf(field: Field) {
  const checkable = field instanceof HTMLInputElement && /checkbox|radio/.test(field.type);
  return checkable ? String(field.checked) : field.value.trim();
}

/** Champs touchés et leur valeur de départ. */
function createTypedFields() {
  const start = new Map<Field, string>();
  return {
    watch(event: FocusEvent) {
      const field = event.target;
      if (!isField(field) || start.has(field) || NOT_A_DRAFT.has(field.type)) return;
      if (!field.form || field.closest("[data-no-guard]")) return;
      start.set(field, valueOf(field));
    },
    changed() {
      return Array.from(start).some(([field, value]) => field.isConnected && valueOf(field) !== value);
    },
  };
}

type Overlay = { close: () => void; watch: (event: FocusEvent) => void };

const OverlayContext = createContext<Overlay | null>(null);

export function OverlayRoot({ dirty, busy, onOpenChange, ...props }: OverlayRootProps) {
  const actions = useRef<DialogPrimitive.Root.Actions>(null);
  const sure = useRef(false);
  const [typed] = useState(createTypedFields);

  const change = useCallback<NonNullable<RootProps["onOpenChange"]>>(
    (open, details) => {
      if (open || sure.current || (!busy && !(dirty ?? typed.changed()))) {
        onOpenChange?.(open, details);
        return;
      }
      details.cancel();
      if (busy) {
        sayBusy();
        return;
      }
      void askLeave().then((ok) => {
        if (!ok) return;
        sure.current = true;
        actions.current?.close();
        sure.current = false;
      });
    },
    [busy, dirty, onOpenChange, typed],
  );
  const overlay = useMemo(
    () => ({ close: () => actions.current?.close(), watch: typed.watch }),
    [typed],
  );

  return (
    <OverlayContext.Provider value={overlay}>
      <DialogPrimitive.Root {...props} actionsRef={actions} onOpenChange={change} />
    </OverlayContext.Provider>
  );
}

/** Contenu de la fenêtre : elle compte comme un niveau tant qu'il est affiché. */
export function OverlayPopup({ children, onFocusCapture, ...props }: DialogPrimitive.Popup.Props) {
  const overlay = useContext(OverlayContext);
  return (
    <DialogPrimitive.Popup
      {...props}
      onFocusCapture={(event) => {
        overlay?.watch(event);
        onFocusCapture?.(event);
      }}
    >
      <OverlayLevel overlay={overlay} />
      {/* Une fenêtre ouverte depuis ce contenu a son propre niveau. */}
      <OverlayContext.Provider value={null}>{children as ReactNode}</OverlayContext.Provider>
    </DialogPrimitive.Popup>
  );
}

function OverlayLevel({ overlay }: { overlay: Overlay | null }) {
  const levels = useBackNav()?.levels;
  useEffect(() => {
    if (!levels || !overlay) return;
    return levels.openLevel({ close: overlay.close });
  }, [levels, overlay]);
  return null;
}
