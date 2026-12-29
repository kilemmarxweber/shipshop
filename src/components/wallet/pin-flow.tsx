"use client";

/** Parcours du code PIN : preuve du titulaire, code actuel, nouveau code, confirmation. */
import { useLeaveGuard } from "@/components/back-nav-context";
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
  /** Où part le code de vérification. */
  codeBy?: "email" | "phone";
  disabled?: boolean;
  frozen?: boolean;
  lockedUntil?: string | null;
  attemptsLeft?: number;
  pendingResetAt?: string | null;
  /** Un nouveau code attend la validation d'un admin Kwetu Shop. */
  reviewPending?: boolean;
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

type Answer = {
  error?: string;
  code?: string;
  attemptsLeft?: number;
  email?: string | null;
  reviewPending?: boolean;
};

/** `pin` : code créé ou changé. `code` : refus qui termine le parcours. */
export type PinFlowEnd = { pin?: string; code?: string };

export function pinRequest(path: string, method: string, body?: object, pin?: string) {
  return fetchJson<Answer>(path, {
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
  intro,
  bare,
  onDone,
  onForgot,
  onClose,
}: {
  flow: PinFlowKind;
  status: PinStatus;
  /** Phrase affichée avant la première consigne. */
  intro?: string;
  /** Sans cadre : déjà dans une fenêtre. */
  bare?: boolean;
  onDone: (end: PinFlowEnd) => void;
  /** Code actuel oublié : en recevoir un pour le remplacer. */
  onForgot?: () => void;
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
  useLeaveGuard({ busy });
  const [wait, setWait] = useState(0);
  const [sentTo, setSentTo] = useState<string | null>(null);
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
    setSentTo(data?.email ?? "ton téléphone");
  }

  /** Mot de passe faux : on s'arrête là, aucun code n'est choisi ni créé. */
  async function leaveProof() {
    setError(null);
    if (needsPassword) {
      setBusy(true);
      const { res, data } = await pinRequest("/api/wallet/pin", "POST", {
        check: true,
        currentPassword: password,
      });
      setBusy(false);
      if (!res.ok) return setError(data?.error ?? "Vérification impossible, réessaie.");
    }
    // Le champ quitte le focus : le clavier sert maintenant au code.
    (document.activeElement as HTMLElement | null)?.blur();
    setStep("new");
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
      const review = (flow.type === "reset" || flow.type === "change") && data?.reviewPending;
      toast.success(
        review
          ? "Demande envoyée : l'équipe Kwetu Shop doit la valider, car tes coordonnées ont changé il y a moins de 48 heures"
          : flow.type === "reset"
          ? "Demande enregistrée : le nouveau code sera actif dans 24 heures"
          : flow.type === "unfreeze"
            ? "Portefeuille dégelé"
            : flow.type === "device"
              ? flow.action === "revoke" ? "Appareil retiré" : "Appareil remis"
              : "Code PIN enregistré",
      );
      return onDone({ pin: review || flow.type === "reset" ? undefined : pin || undefined });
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
      onDone({ code: reason || "FAILED" });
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

  const byEmail = status.codeBy !== "phone";
  const prompt =
    step === "proof"
      ? flow.type === "reset"
        ? `Pour te reconnaître, il faut ${needsPassword ? "ton mot de passe et " : ""}un code envoyé ${byEmail ? "par e-mail" : "sur ton téléphone"}. Le nouveau code PIN sera actif dans 24 heures.`
        : needsPassword
          ? "Entre d'abord ton mot de passe Kwetu Shop."
          : `Demande un code ${byEmail ? "par e-mail" : "sur ton téléphone"}, puis entre-le.`
      : step === "current"
        ? flow.type === "change" ? "Ton code PIN actuel" : "Ton code PIN"
        : step === "new"
          ? "Choisis un code de 4 chiffres"
          : "Entre le même code une deuxième fois";

  const ready =
    (!needsPassword || password.length > 0) && (!needsCode || (code.trim().length >= 4 && !otp.expired));

  return (
    <div
      className={`flex flex-col items-center gap-4 text-center ${bare ? "" : "rounded-3xl border border-border bg-card p-6"}`}
    >
      <h2 className="text-lg font-extrabold">{flow.type !== "device"
          ? TITLES[flow.type]
          : flow.action === "revoke" ? "Retirer cet appareil ?" : "Remettre cet appareil ?"}</h2>
      <p className="text-sm text-muted-foreground">
        {intro && step === "proof" ? `${intro} ` : ""}
        {prompt}
      </p>
      {error ? <p aria-live="polite" className="text-sm font-bold text-destructive">{error}</p> : null}

      {step === "proof" ? (
        <form
          className="grid w-full gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (ready && !busy) void leaveProof();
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
              {sentTo ? (
                <p aria-live="polite" className="text-sm text-muted-foreground">
                  Code envoyé à {sentTo}. Pense à regarder les spams.
                </p>
              ) : null}
              <CodeCountdown codeKey="pin" />
              <Button type="button" variant="outline" disabled={busy || cooling} onClick={() => void sendCode()}>
                {cooling
                  ? `Renvoyer le code dans ${wait} s`
                  : sentTo
                    ? "Renvoyer le code"
                    : byEmail
                      ? "Recevoir le code par e-mail"
                      : "Recevoir le code"}
              </Button>
            </>
          ) : null}
          <Button type="submit" disabled={!ready || busy}>{busy ? "Vérification…" : "Continuer"}</Button>
        </form>
      ) : busy ? (
        <p className="grid h-72 place-items-center text-muted-foreground">Vérification…</p>
      ) : (
        <PinPad value={step === "current" ? current : step === "new" ? next : again} onChange={typed} />
      )}

      {step === "current" && onForgot ? (
        <Button variant="outline" disabled={busy} onClick={onForgot}>
          Code oublié ? Recevoir un code
        </Button>
      ) : null}
      <Button variant="ghost" disabled={busy} onClick={onClose}>Annuler</Button>
    </div>
  );
}
