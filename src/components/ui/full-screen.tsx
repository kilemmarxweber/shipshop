"use client";

import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import { OverlayPopup, OverlayRoot } from "@/components/nav/overlay-back";
import { cn } from "@/lib/utils";
import type { ReactNode } from "react";

/**
 * Étape en plein écran (page de réussite, scanner…) : par-dessus l'app,
 * focus gardé à l'intérieur, Échap pour fermer.
 */
export function FullScreen({
  open,
  onClose,
  label,
  className,
  children,
}: {
  open: boolean;
  onClose: () => void;
  /** Nom lu par les lecteurs d'écran. */
  label: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <OverlayRoot open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogPrimitive.Portal>
        <OverlayPopup
          aria-label={label}
          className={cn(
            "fixed inset-0 z-[70] flex flex-col overflow-x-hidden overflow-y-auto bg-background px-6 pt-[calc(env(safe-area-inset-top,0px)+1.5rem)] pb-[calc(env(safe-area-inset-bottom,0px)+1.5rem)] text-foreground outline-none duration-200 data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0",
            className,
          )}
        >
          {children}
        </OverlayPopup>
      </DialogPrimitive.Portal>
    </OverlayRoot>
  );
}
