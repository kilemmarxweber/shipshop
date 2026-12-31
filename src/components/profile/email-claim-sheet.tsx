"use client";

import {
  ContactProofField,
  proofBody,
  proofMethodOf,
  sendProofCode,
  type ProofMethod,
} from "@/components/profile/contact-proof-field";
import { CodeCountdown } from "@/components/code-countdown";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
} from "@/components/ui/sheet";
import { authClient } from "@/lib/auth-client";
import { clearCode, noteCodeSent, useCodeCountdown } from "@/lib/code-expiry";
import { fetchJson } from "@/lib/fetch-json";
import { loginHref } from "@/lib/safe-next";
import { Mail } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const NETWORKS: Record<string, string> = {
  tiktok: "TikTok",
  facebook: "Facebook",
  google: "Google",
};

/**
 * Compte ouvert avec un réseau qui n'a pas partagé l'e-mail : relier un
 * e-mail vérifié par code. Si l'e-mail a déjà un compte Kuetu Shop, le réseau
 * y est rattaché ; il faut alors se reconnecter sur ce compte.
 */
export function EmailClaimSheet({
  open,
  onClose,
  provider,
  onDone,
}: {
  open: boolean;
  onClose: () => void;
  provider?: string | null;
  onDone: () => void;
}) {
  const router = useRouter();
  const network = provider ? (NETWORKS[provider] ?? null) : null;
  const [step, setStep] = useState<"email" | "code">("email");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [proofMethod, setProofMethod] = useState<ProofMethod | null>(null);
  const [proof, setProof] = useState("");
  const otp = useCodeCountdown("email-claim");

  function reset() {
    setStep("email");
    setCode("");
    setBusy(false);
  }

  async function send() {
    const value = email.trim().toLowerCase();
    if (!EMAIL_RE.test(value)) {
      toast.error("Entre une adresse e-mail valide");
      return;
    }
    setBusy(true);
    const { res, data } = await fetchJson<{ error?: string }>(
      "/api/account/email-claim/request",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: value, ...proofBody(proofMethod, proof) }),
      },
    );
    setBusy(false);
    if (!res.ok) {
      const asked = proofMethodOf(data);
      if (asked) {
        setProofMethod(asked);
        if (asked === "code" && !proofMethod) void sendProofCode();
      }
      toast.error(data?.error ?? "Envoi impossible");
      return;
    }
    setEmail(value);
    noteCodeSent("email-claim", data);
    // La preuve a servi : son code est consommé.
    clearCode("contact-change");
    setCode("");
    setStep("code");
    toast.success(`Code envoyé à ${value}`);
  }

  async function confirm() {
    if (!/^\d{6}$/.test(code.trim())) {
      toast.error("Le code fait 6 chiffres");
      return;
    }
    setBusy(true);
    const { res, data } = await fetchJson<{
      status?: "updated" | "merged" | "review";
      message?: string;
      error?: string;
    }>("/api/account/email-claim/confirm", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: code.trim() }),
    });
    if (!res.ok) {
      setBusy(false);
      toast.error(data?.error ?? "Vérification impossible");
      return;
    }
    clearCode("email-claim");
    reset();
    onClose();
    if (data?.status === "merged") {
      // La session de ce compte est fermée : se connecter sur l'autre.
      toast.success(
        `${network ?? "Ton réseau"} est relié à ton compte. Connecte-toi avec ${email}.`,
      );
      await authClient.signOut().catch(() => undefined);
      router.replace(loginHref("/profile"));
      return;
    }
    toast.success(data?.message ?? "E-mail vérifié");
    onDone();
  }

  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <SheetContent
        side="bottom"
        className="gap-4 rounded-t-[22px] border-border bg-popover px-5 pt-5 pb-[calc(1.5rem+env(safe-area-inset-bottom,0px))]"
      >
        <div className="flex items-start gap-3 pr-8">
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary/15 text-primary">
            <Mail className="size-5" />
          </span>
          <div className="space-y-1">
            <SheetTitle className="text-lg font-extrabold">
              {step === "email" ? "Ajoute ton e-mail" : "Entre le code"}
            </SheetTitle>
            <SheetDescription>
              {step === "email"
                ? `${network ? `${network} ne partage pas ton e-mail.` : "Ton compte n’a pas encore d’e-mail."} Relie-le pour retrouver ton compte, tes commandes et récupérer l’accès.`
                : `Code à 6 chiffres envoyé à ${email}. Si cet e-mail a déjà un compte Kuetu Shop, ${network ?? "ce réseau"} y sera relié.`}
            </SheetDescription>
          </div>
        </div>
        <form
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            void (step === "email" ? send() : confirm());
          }}
        >
          {step === "email" ? (
            <Input
              key="email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="ton.email@exemple.com"
              autoComplete="email"
              aria-label="Adresse e-mail"
              autoFocus
              className="h-12"
            />
          ) : (
            <Input
              key="code"
              inputMode="numeric"
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
              placeholder="000000"
              autoComplete="one-time-code"
              aria-label="Code de vérification"
              autoFocus
              className="h-12 text-center text-xl tracking-[0.4em]"
            />
          )}
          {step === "code" ? <CodeCountdown codeKey="email-claim" /> : null}
          {step === "email" && proofMethod ? (
            <ContactProofField method={proofMethod} value={proof} onChange={setProof} className="h-12" />
          ) : null}
          <Button type="submit" disabled={busy || (step === "code" && otp.expired)} className="h-12 w-full bg-trust text-base font-extrabold text-trust-foreground hover:bg-trust/85">
            {busy ? "…" : step === "email" ? "Recevoir le code" : "Vérifier"}
          </Button>
        </form>
        {step === "code" ? (
          <div className="flex justify-center gap-6 text-sm font-bold">
            <button type="button" disabled={busy} onClick={reset} className="cursor-pointer">
              Changer d’e-mail
            </button>
            <button type="button" disabled={busy} onClick={() => void send()} className="cursor-pointer">
              Renvoyer le code
            </button>
          </div>
        ) : null}
      </SheetContent>
    </Sheet>
  );
}
