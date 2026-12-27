"use client";

/** Fenêtre du code PIN au moment de payer, montée une fois à la racine. */
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { PIN_LENGTH, PinPad } from "@/components/wallet/pin-pad";
import { formatMoney } from "@/lib/utils";
import { pinStore, type PinAsk } from "@/lib/wallet-pin/prompt";
import Link from "next/link";
import { useState, useSyncExternalStore } from "react";

/** Refus que retaper le code ne changera pas. */
const BLOCKING = new Set(["PIN_LOCKED", "PIN_DISABLED", "WALLET_FROZEN"]);

export function PinPromptHost() {
  const ask = useSyncExternalStore(pinStore.subscribe, pinStore.get, () => null);
  return ask ? <PinDialog key={ask.id} ask={ask} /> : null;
}

function PinDialog({ ask }: { ask: PinAsk }) {
  const [pin, setPin] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [blocked, setBlocked] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const amount = ask.amounts.map((row) => formatMoney(row.cents, row.currency)).join(" + ");

  function cancel() {
    if (busy) return;
    pinStore.close();
    ask.cancel();
  }

  async function submit(code: string) {
    setBusy(true);
    setError(null);
    let result;
    try {
      result = await ask.submit(code);
    } catch {
      const data = { error: "Connexion interrompue : vérifie l’état du paiement avant de recommencer" };
      result = { res: Response.json(data, { status: 503 }), data };
    }
    const body = (result.data ?? {}) as { code?: string; error?: string; attemptsLeft?: number };
    if (!result.res.ok && body.code === "PIN_INVALID") {
      const left = Number(body.attemptsLeft);
      setError(left > 0 ? `Code incorrect. ${left} essai${left > 1 ? "s" : ""} avant blocage.` : "Code incorrect.");
    } else if (!result.res.ok && BLOCKING.has(body.code ?? "")) {
      setBlocked(body.error ?? "Paiement impossible");
    } else {
      pinStore.close();
      ask.done(result);
      return;
    }
    setPin("");
    setBusy(false);
  }

  function change(next: string) {
    setPin(next);
    if (next.length === PIN_LENGTH) void submit(next);
    else if (next) setError(null);
  }

  return (
    <Dialog open onOpenChange={(open) => !open && cancel()}>
      <DialogContent showCloseButton={false} className="justify-items-center text-center">
        <DialogTitle className="text-base font-extrabold">{ask.title ?? "Confirme avec ton code PIN"}</DialogTitle>
        {amount ? <p className="font-heading text-3xl font-extrabold">{amount}</p> : null}
        <p aria-live="polite" className={error || blocked ? "font-semibold text-destructive" : "text-muted-foreground"}>
          {blocked ?? error ?? "Code PIN du portefeuille"}
        </p>
        {blocked ? null : busy ? (
          <p className="grid h-72 place-items-center text-muted-foreground">Vérification…</p>
        ) : (
          <PinPad value={pin} onChange={change} />
        )}
        <div className="flex w-full items-center justify-between">
          <Button variant="ghost" disabled={busy} onClick={cancel}>
            Annuler
          </Button>
          <Link href="/wallet/pin" className="text-sm font-bold text-primary" onClick={cancel}>
            {blocked ? "Gérer mon code PIN" : "Code oublié ?"}
          </Link>
        </div>
      </DialogContent>
    </Dialog>
  );
}
