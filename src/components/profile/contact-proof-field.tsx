"use client";

import { CodeCountdown } from "@/components/code-countdown";
import { Input } from "@/components/ui/input";
import { noteCodeSent } from "@/lib/code-expiry";
import { fetchJson } from "@/lib/fetch-json";
import { useState } from "react";
import { toast } from "sonner";

export type ProofMethod = "password" | "code";

/** Ce qu'on ajoute au corps de la demande. */
export function proofBody(method: ProofMethod | null, value: string) {
  if (!method || !value) return {};
  return method === "password" ? { currentPassword: value } : { securityCode: value.trim() };
}

/** Code `CONTACT_PROOF_*` d'une réponse → champ à afficher. */
export function proofMethodOf(data: unknown): ProofMethod | null {
  const row = data as { code?: string; method?: ProofMethod } | null;
  return row?.code?.startsWith("CONTACT_PROOF") ? (row.method ?? "password") : null;
}

export async function sendProofCode() {
  const { res, data } = await fetchJson<{ error?: string }>("/api/profile/security-code", {
    method: "POST",
  });
  if (res.ok) {
    noteCodeSent("contact-change", data);
    toast.success("Code envoyé sur tes coordonnées actuelles");
  } else toast.error(data?.error ?? "Envoi impossible");
}

export function ContactProofField({
  method,
  value,
  onChange,
  className,
}: {
  method: ProofMethod;
  value: string;
  onChange: (value: string) => void;
  className?: string;
}) {
  const [sending, setSending] = useState(false);
  const password = method === "password";
  return (
    <div className="flex flex-col gap-1.5">
      <p className="text-[13px] leading-[18px] text-muted-foreground">
        {password
          ? "Pour changer ton numéro ou ton e-mail, confirme ton mot de passe."
          : "Pour changer ton numéro ou ton e-mail, entre le code reçu."}
      </p>
      <Input
        type={password ? "password" : "text"}
        inputMode={password ? undefined : "numeric"}
        autoComplete={password ? "current-password" : "one-time-code"}
        aria-label={password ? "Mot de passe actuel" : "Code de vérification"}
        placeholder={password ? "Mot de passe actuel" : "Code à 6 chiffres"}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className={className}
        autoFocus
      />
      {password ? null : <CodeCountdown codeKey="contact-change" />}
      {password ? null : (
        <button
          type="button"
          disabled={sending}
          onClick={async () => {
            setSending(true);
            await sendProofCode();
            setSending(false);
          }}
          className="self-start text-sm font-bold text-primary"
        >
          Renvoyer le code
        </button>
      )}
    </div>
  );
}
