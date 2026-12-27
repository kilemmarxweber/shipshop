"use client";

import { useLeaveGuard } from "@/components/back-nav-context";
import { cn } from "@/lib/utils";
import { ChevronDown, CircleAlert, type LucideIcon } from "lucide-react";
import { useId, useState, type ReactNode } from "react";

/**
 * Tiroir : une ligne (icône, titre, résumé) qui ouvre son contenu au clic.
 * Le contenu n'est monté qu'à la première ouverture, puis gardé : refermer un
 * tiroir par erreur ne perd pas la saisie.
 */
export function DrawerRow({
  icon: Icon,
  title,
  hint,
  warning = false,
  first = false,
  right,
  open,
  onToggle,
  children,
}: {
  icon: LucideIcon;
  title: string;
  hint?: string;
  /** Le résumé signale un manque. */
  warning?: boolean;
  /** Pas de trait au-dessus. */
  first?: boolean;
  /** À droite du titre, avant la flèche (ex. logo à choisir). */
  right?: ReactNode;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  const id = useId();
  const [seen, setSeen] = useState(open);
  if (open && !seen) setSeen(true);
  const arrow = (
    <ChevronDown
      aria-hidden
      className={cn(
        "size-[18px] shrink-0 text-muted-foreground transition-transform",
        open && "rotate-180",
      )}
    />
  );
  return (
    <div className={cn(!first && "border-t border-[rgba(127,127,140,0.22)]")}>
      {/* `right` se touche tout seul : à côté du bouton du titre, pas dedans. */}
      <div className="flex items-center">
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={open}
          aria-controls={id}
          className="flex min-h-14 min-w-0 flex-1 cursor-pointer items-center gap-3 px-3.5 py-2 text-left outline-none hover:bg-[rgba(127,127,140,0.08)] focus-visible:bg-[rgba(127,127,140,0.14)]"
        >
          <Icon aria-hidden className="size-5 shrink-0 text-primary" />
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-bold">{title}</span>
            {hint ? (
              <span
                className={cn(
                  "block text-xs leading-[17px]",
                  !open && "truncate",
                  warning ? "text-foreground" : "text-muted-foreground",
                )}
              >
                {hint}
              </span>
            ) : null}
          </span>
          {warning ? <CircleAlert aria-hidden className="size-[18px] shrink-0 text-[#f5a524]" /> : null}
          {right ? null : arrow}
        </button>
        {right}
        {right ? (
          <button
            type="button"
            tabIndex={-1}
            aria-hidden
            onClick={onToggle}
            className="grid cursor-pointer self-stretch place-items-center pr-3.5 pl-3"
          >
            {arrow}
          </button>
        ) : null}
      </div>
      <div id={id} hidden={!open}>
        {seen ? <div className="flex flex-col gap-3 px-3.5 pt-1 pb-4">{children}</div> : null}
      </div>
    </div>
  );
}

/** Bas d'un tiroir de formulaire : « Annuler » n'apparaît qu'après une saisie. */
export function DrawerActions({
  dirty,
  saving,
  label,
  onCancel,
}: {
  dirty: boolean;
  saving: boolean;
  /** Nom lu par les lecteurs d'écran : « Enregistrer l'identité ». */
  label: string;
  onCancel: () => void;
}) {
  useLeaveGuard({ dirty, busy: saving });
  const button =
    "min-h-[46px] cursor-pointer rounded-xl px-3 text-sm font-extrabold outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-default disabled:opacity-45";
  return (
    <div className="mt-0.5 flex gap-2">
      {dirty ? (
        <button
          type="button"
          disabled={saving}
          onClick={onCancel}
          className={cn(button, "flex-1 bg-[rgba(127,127,140,0.14)]")}
        >
          Annuler
        </button>
      ) : null}
      <button
        type="submit"
        aria-label={label}
        aria-busy={saving || undefined}
        disabled={!dirty || saving}
        className={cn(button, "flex-2 bg-primary text-primary-foreground")}
      >
        {saving ? "Enregistrement…" : "Enregistrer"}
      </button>
    </div>
  );
}
