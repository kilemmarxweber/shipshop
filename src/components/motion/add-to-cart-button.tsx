"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Check, Loader2, ShoppingCart } from "lucide-react";
import { Button } from "@/components/ui/button";
import { MOTION, haptic } from "@/lib/motion";
import { cn } from "@/lib/utils";

/**
 * Ajout au panier (port de `AddToCartButton` mobile) :
 * appui → chargement → coche « Ajouté » 1,4 s, puis retour à l'état normal.
 * La coche n'apparaît que si `onAdd` renvoie `true` (le serveur a accepté).
 * Un 2e clic pendant le chargement ou la coche est ignoré.
 */
export function AddToCartButton({
  onAdd,
  label,
  busyLabel,
  addedLabel,
  disabled,
  className,
  variant = "secondary",
  icon,
  holdMs = MOTION.successHoldMs,
  onSettled,
}: {
  onAdd: () => Promise<boolean>;
  label: ReactNode;
  busyLabel: ReactNode;
  addedLabel: ReactNode;
  disabled?: boolean;
  className?: string;
  variant?: "default" | "secondary" | "outline";
  icon?: ReactNode;
  /** Durée d'affichage de la coche. */
  holdMs?: number;
  /** Appelé après la coche (ex. passer à l'écran « ajouté »). */
  onSettled?: () => void;
}) {
  const [state, setState] = useState<"idle" | "busy" | "done">("idle");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  async function press() {
    if (state !== "idle") return;
    haptic("tap");
    setState("busy");
    let ok = false;
    try {
      ok = await onAdd();
    } catch {
      ok = false;
    }
    if (!ok) {
      haptic("error");
      setState("idle");
      return;
    }
    haptic("success");
    setState("done");
    timer.current = setTimeout(() => {
      setState("idle");
      onSettled?.();
    }, holdMs);
  }

  return (
    <Button
      type="button"
      variant={variant}
      onClick={() => void press()}
      disabled={disabled || state === "busy"}
      aria-busy={state === "busy"}
      aria-live="polite"
      className={cn(
        "ss-press gap-2 transition-colors",
        state === "done" && "bg-trust text-trust-foreground hover:bg-trust",
        className,
      )}
    >
      {state === "busy" ? (
        <>
          <Loader2 className="size-4 animate-spin" />
          {busyLabel}
        </>
      ) : state === "done" ? (
        <>
          <Check className="ss-check-in size-4" strokeWidth={3} />
          {addedLabel}
        </>
      ) : (
        <>
          {icon ?? <ShoppingCart className="size-4" />}
          {label}
        </>
      )}
    </Button>
  );
}
