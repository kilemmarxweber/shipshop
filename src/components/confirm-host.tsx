"use client";

/**
 * Affiche les questions de `askConfirm`, au-dessus de tout : page, fenêtre,
 * lecteur de story ou live (jusqu'à z-500).
 */
import { useSyncExternalStore } from "react";
import { Dialog } from "@base-ui/react/dialog";
import { Button } from "@/components/ui/button";
import { confirmStore } from "@/lib/confirm";

export function ConfirmHost() {
  const ask = useSyncExternalStore(confirmStore.subscribe, confirmStore.get, () => null);
  if (!ask) return null;
  return (
    <Dialog.Root key={ask.id} open onOpenChange={(open) => !open && confirmStore.answer(false)}>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-[600] bg-black/55" />
        <Dialog.Popup className="fixed top-1/2 left-1/2 z-[600] grid w-full max-w-[calc(100%-2rem)] -translate-x-1/2 -translate-y-1/2 gap-3 rounded-xl bg-popover p-4 text-sm text-popover-foreground ring-1 ring-foreground/10 outline-none sm:max-w-sm">
          <Dialog.Title className="text-base font-extrabold">{ask.title}</Dialog.Title>
          {ask.description ? (
            <Dialog.Description className="text-muted-foreground">{ask.description}</Dialog.Description>
          ) : null}
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button variant="outline" className="h-11 sm:h-9" onClick={() => confirmStore.answer(false)}>
              {ask.cancelLabel ?? "Retour"}
            </Button>
            <Button
              variant={ask.destructive === false ? "default" : "destructive"}
              className="h-11 sm:h-9"
              onClick={() => confirmStore.answer(true)}
            >
              {ask.confirmLabel ?? "Confirmer"}
            </Button>
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
