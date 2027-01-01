"use client";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import type { CourierCredentials } from "@/lib/shop-users-client";
import { Copy, ShieldCheck } from "lucide-react";
import { toast } from "sonner";

export type ShownCredentials = CourierCredentials & { name: string };

/** Identifiants d'un compte livreur qui vient d'être créé : montrés une seule fois, à transmettre. */
export function CredentialsDialog({ shown, onClose }: { shown: ShownCredentials; onClose: () => void }) {
  async function copy() {
    const text = [
      `Bonjour ${shown.name},`,
      "votre compte livreur Kuetu Shop est prêt.",
      "",
      `Numéro : ${shown.login}`,
      `Mot de passe provisoire : ${shown.temporaryPassword}`,
      "",
      "Connectez-vous dans Kuetu Shop avec ce numéro. Vous devrez choisir votre propre mot de passe à la première connexion.",
    ].join("\n");
    try {
      await navigator.clipboard.writeText(text);
      toast.success("Identifiants copiés");
    } catch {
      toast.error("Copie impossible : recopiez le mot de passe affiché");
    }
  }
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="rounded-2xl" showCloseButton={false}>
        <DialogTitle className="text-lg leading-6 font-extrabold">Compte du livreur créé</DialogTitle>
        <DialogDescription className="text-[13px] leading-[19px]">
          Transmettez ces identifiants à {shown.name}. Ce mot de passe ne sera plus affiché ; il devra le changer à sa
          première connexion.
        </DialogDescription>
        <dl className="rounded-xl border border-border bg-surface-2 p-3.5">
          <dt className="text-xs font-bold text-muted-foreground">Numéro de connexion</dt>
          <dd className="text-[17px] font-bold break-words">{shown.login}</dd>
          <dt className="mt-3 border-t border-border pt-3 text-xs font-bold text-muted-foreground">
            Mot de passe provisoire
          </dt>
          <dd className="font-mono text-2xl font-extrabold tracking-wider break-all">{shown.temporaryPassword}</dd>
        </dl>
        <p className="flex gap-2 text-xs leading-[17px] text-muted-foreground">
          <ShieldCheck aria-hidden className="size-4 shrink-0" />
          Ne les partagez qu’avec le livreur.
        </p>
        <div className="flex gap-2.5">
          <Button type="button" variant="outline" className="h-12 flex-1 rounded-xl text-sm font-extrabold" onClick={onClose}>
            Fermer
          </Button>
          <Button type="button" className="h-12 flex-1 rounded-xl text-sm font-extrabold" onClick={() => void copy()}>
            <Copy aria-hidden />
            Copier
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
