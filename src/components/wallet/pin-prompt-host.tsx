"use client";

/** Fenêtre du code PIN au moment de payer, montée une fois à la racine. */
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { PinFlow, type PinFlowEnd, type PinStatus } from "@/components/wallet/pin-flow";
import { PIN_LENGTH, PinPad } from "@/components/wallet/pin-pad";
import { fetchJson } from "@/lib/fetch-json";
import { formatMoney } from "@/lib/utils";
import { pinStore, type PinAsk } from "@/lib/wallet-pin/prompt";
import Link from "next/link";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";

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
  /** Parcours ouvert dans la fenêtre : créer le code, ou le remplacer s'il est oublié. */
  const [flow, setFlow] = useState<"create" | "reset" | null>(ask.setup ? "create" : null);
  const [status, setStatus] = useState<PinStatus | null>(null);
  const amount = ask.amounts.map((row) => formatMoney(row.cents, row.currency)).join(" + ");

  function cancel() {
    if (busy) return;
    pinStore.close();
    ask.cancel();
  }

  const failed = useCallback(() => {
    pinStore.close();
    const data = { error: "Impossible de charger le code PIN, réessaie" };
    ask.done({ res: Response.json(data, { status: 503 }), data });
  }, [ask]);

  useEffect(() => {
    if (!flow || status) return;
    let live = true;
    void fetchJson<PinStatus>("/api/wallet/pin", { cache: "no-store" }).then(({ res, data }) => {
      if (!live) return;
      if (res.ok && data) setStatus(data);
      else failed();
    });
    return () => {
      live = false;
    };
  }, [flow, status, failed]);

  function flowDone(end: PinFlowEnd) {
    // Code créé : le paiement déjà demandé continue avec lui.
    if (flow === "create" && end.pin) {
      setFlow(null);
      return void submit(end.pin);
    }
    // Créé entre-temps sur un autre appareil : il suffit de le taper.
    if (end.code === "PIN_EXISTS") return setFlow(null);
    cancel();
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

  if (flow) {
    return (
      <Dialog open onOpenChange={(open) => !open && cancel()}>
        <DialogContent showCloseButton={false} className="max-h-[92dvh] gap-3 overflow-y-auto text-center">
          <DialogTitle className="sr-only">Code PIN du portefeuille</DialogTitle>
          {flow === "create" && amount ? (
            <p className="font-heading text-2xl font-extrabold">{amount}</p>
          ) : null}
          {status ? (
            <PinFlow
              key={flow}
              bare
              flow={{ type: flow }}
              status={status}
              intro={flow === "create" ? "Pour payer, il te faut un code PIN." : undefined}
              onDone={flowDone}
              onClose={() => (flow === "reset" ? setFlow(null) : cancel())}
            />
          ) : (
            <p className="grid h-72 place-items-center text-muted-foreground">Chargement…</p>
          )}
        </DialogContent>
      </Dialog>
    );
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
          {blocked ? (
            <Link href="/wallet/pin" className="text-sm font-bold text-primary" onClick={cancel}>
              Gérer mon code PIN
            </Link>
          ) : (
            <Button variant="outline" disabled={busy} onClick={() => setFlow("reset")}>
              Code oublié ?
            </Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
