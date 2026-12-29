"use client";

/** Parcours du code PIN : preuve du titulaire, code actuel, nouveau code, confirmation. */
import { CodeCountdown } from "@/components/code-countdown";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PIN_LENGTH, PinPad } from "@/components/wallet/pin-pad";
import { clearCode, noteCodeSent, useCodeCountdown } from "@/lib/code-expiry";
import { fetchJson } from "@/lib/fetch-json";
import { useEffect, useState } from "react";
import { toast } from "sonner";

export type PinStatus = {
  hasPin: boolean;
  /** Le compte a un mot de passe : il sert de preuve, sinon un code envoyé. */
  hasPassword: boolean;
  disabled?: boolean;
  frozen?: boolean;
  lockedUntil?: string | null;
  attemptsLeft?: number;
  pendingResetAt?: string | null;
  withdrawHoldUntil?: string | null;
  withdrawBlocked?: boolean;
};

export type PinFlowKind =
  | { type: "create" | "change" | "reset" | "unfreeze" }
  | { type: "device"; id: string; action: "revoke" | "restore" };

type Step = "proof" | "current" | "new" | "confirm";

/** Attente avant « Renvoyer le code » (le serveur en accepte 5 par 15 min). */
const RESEND_S = 45;

const TITLES = {
  create: "Créer mon code PIN",
  change: "Changer mon code PIN",
  reset: "Code PIN oublié",
  unfreeze: "Dégeler le portefeuille",
  device: "Confirmer",
} as const;

type Refusal = { error?: string; code?: string; attemptsLeft?: number };

export function pinRequest(path: string, method: string, body?: object, pin?: string) {
  return fetchJson<Refusal>(path, {
    method,
    headers: {
      ...(body ? { "Content-Type": "application/json" } : {}),
      ...(pin ? { "X-Wallet-Pin": pin } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
}

export function PinFlow({
  flow,
  status,
  onDone,
  onClose,
}: {
  flow: PinFlowKind;
  status: PinStatus;
  onDone: () => void;
  onClose: () => void;
}) {
  const needsProof = flow.type === "create" || flow.type === "reset";
  /** PIN oublié : mot de passe ET code. */
  const needsPassword = needsProof && status.hasPassword;
  const needsCode = flow.type === "reset" || (flow.type === "create" && !status.hasPassword);

  const [step, setStep] = useState<Step>(needsProof ? "proof" : "current");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [again, setAgain] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [wait, setWait] = useState(0);
  const otp = useCodeCountdown("pin");
  const cooling = wait > 0 && !otp.expired;

  useEffect(() => {
    if (wait <= 0) return;
    const timer = setTimeout(() => setWait((left) => left - 1), 1000);
    return () => clearTimeout(timer);
  }, [wait]);

  async function sendCode() {
    setBusy(true);
    setError(null);
    const { res, data } = await pinRequest("/api/wallet/pin/code", "POST", {
      purpose: flow.type === "reset" ? "reset" : "create",
    });
    setBusy(false);
    if (!res.ok) return setError(data?.error ?? "Envoi impossible, réessaie.");
    setWait(RESEND_S);
    noteCodeSent("pin", data);
    setCode("");
    toast.success("Code envoyé");
  }

  function call(currentPin: string, pin: string) {
    const proof = {
      ...(needsPassword ? { currentPassword: password } : {}),
      ...(needsCode ? { securityCode: code.trim() } : {}),
    };
    if (flow.type === "create") return pinRequest("/api/wallet/pin", "POST", { pin, confirmPin: pin, ...proof });
    if (flow.type === "change") return pinRequest("/api/wallet/pin", "PATCH", { currentPin, pin, confirmPin: pin });
    if (flow.type === "reset") return pinRequest("/api/wallet/pin/reset", "POST", { pin, confirmPin: pin, ...proof });
    if (flow.type === "device") {
      const path = `/api/wallet/devices/${encodeURIComponent(flow.id)}`;
      return pinRequest(path, "POST", { action: flow.action }, currentPin);
    }
    return pinRequest("/api/wallet/freeze", "DELETE", undefined, currentPin);
  }

  async function submit(currentPin: string, pin: string) {
    setBusy(true);
    setError(null);
    const { res, data } = await call(currentPin, pin);
    if (res.ok) {
      if (needsCode) clearCode("pin");
      toast.success(
        flow.type === "reset"
          ? "Demande enregistrée : le nouveau code sera actif dans 24 heures"
          : flow.type === "unfreeze"
            ? "Portefeuille dégelé"
            : flow.type === "device"
              ? flow.action === "revoke" ? "Appareil retiré" : "Appareil remis"
              : "Code PIN enregistré",
      );
      return onDone();
    }
    const reason = data?.code ?? "";
    const message = data?.error ?? "Opération impossible pour le moment";
    setBusy(false);
    setNext("");
    setAgain("");
    if (reason === "PIN_INVALID") {
      const left = Number(data?.attemptsLeft);
      setCurrent("");
      setStep("current");
      setError(left > 0 ? `${message}. ${left} essai(s) avant blocage.` : message);
    } else if (reason === "PIN_TOO_SIMPLE" || reason === "PIN_MISMATCH") {
      setStep("new");
      setError(message);
    } else if (reason.startsWith("OWNER_PROOF")) {
      setStep("proof");
      setError(message);
    } else {
      toast.error(message);
      onDone();
    }
  }

  function typed(value: string) {
    if (value) setError(null);
    const full = value.length === PIN_LENGTH;
    if (step === "current") {
      setCurrent(value);
      if (!full) return;
      if (flow.type === "change") setStep("new");
      else void submit(value, "");
    } else if (step === "new") {
      setNext(value);
      if (full) setStep("confirm");
    } else {
      setAgain(value);
      if (!full) return;
      if (value === next) void submit(current, next);
      else {
        setNext("");
        setAgain("");
        setStep("new");
        setError("Les deux codes sont différents : recommence.");
      }
    }
  }

  const prompt =
    step === "proof"
      ? flow.type === "reset"
        ? "Pour te reconnaître, il faut ton mot de passe et un code envoyé. Le nouveau code PIN sera actif dans 24 heures."
        : needsPassword
          ? "Entre ton mot de passe ShipShop."
          : "Demande un code, puis entre-le."
      : step === "current"
        ? flow.type === "change" ? "Ton code PIN actuel" : "Ton code PIN"
        : step === "new"
          ? "Choisis un code de 4 chiffres"
          : "Entre le même code une deuxième fois";

  const ready =
    (!needsPassword || password.length > 0) && (!needsCode || (code.trim().length >= 4 && !otp.expired));

  return (
    <div className="flex flex-col items-center gap-4 rounded-3xl border border-border bg-card p-6 text-center">
      <h2 className="text-lg font-extrabold">{TITLES[flow.type]}</h2>
      <p className="text-sm text-muted-foreground">{prompt}</p>
      {error ? <p aria-live="polite" className="text-sm font-bold text-destructive">{error}</p> : null}

      {step === "proof" ? (
        <form
          className="grid w-full gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (!ready || busy) return;
            setError(null);
            // Le champ quitte le focus : le clavier sert maintenant au code.
            (document.activeElement as HTMLElement | null)?.blur();
            setStep("new");
          }}
        >
          {needsPassword ? (
            <Input
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              placeholder="Mot de passe"
              aria-label="Mot de passe"
              autoComplete="current-password"
            />
          ) : null}
          {needsCode ? (
            <>
              <Input
                value={code}
                onChange={(event) => setCode(event.target.value)}
                placeholder="Code reçu"
                aria-label="Code reçu"
                inputMode="numeric"
                autoComplete="one-time-code"
              />
              <CodeCountdown codeKey="pin" />
              <Button type="button" variant="ghost" disabled={busy || cooling} onClick={() => void sendCode()}>
                {cooling ? `Renvoyer le code dans ${wait} s` : "Envoyer le code"}
              </Button>
            </>
          ) : null}
          <Button type="submit" disabled={!ready || busy}>Continuer</Button>
        </form>
      ) : busy ? (
        <p className="grid h-72 place-items-center text-muted-foreground">Vérification…</p>
      ) : (
        <PinPad value={step === "current" ? current : step === "new" ? next : again} onChange={typed} />
      )}

      <Button variant="ghost" disabled={busy} onClick={onClose}>Annuler</Button>
    </div>
  );
}
