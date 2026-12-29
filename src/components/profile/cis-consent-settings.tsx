"use client";

import { fetchJson } from "@/lib/fetch-json";
import { cn } from "@/lib/utils";
import { Sparkles } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";

type Consent = { status: "accepted" | "refused" | "withdrawn"; policyVersion: string };

/** Recommandations personnalisées (CIS) : interrupteur + politique en vigueur. */
export function CisConsentSettings() {
  const [consent, setConsent] = useState<Consent | null>(null);
  const [policy, setPolicy] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void fetchJson<{ consent?: Consent | null; policyVersion?: string }>(
      "/api/cis/consent",
      { cache: "no-store" },
    ).then(({ data }) => {
      setConsent(data?.consent ?? null);
      setPolicy(data?.policyVersion ?? "");
      setLoaded(true);
    });
  }, []);

  async function choose(status: Consent["status"]) {
    setBusy(true);
    const { res, data } = await fetchJson<{ consent?: Consent; error?: string }>(
      "/api/cis/consent",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status, eraseData: status !== "accepted" }),
      },
    );
    setBusy(false);
    if (!res.ok || !data?.consent) {
      toast.error(data?.error ?? "Impossible d’enregistrer le consentement");
      return;
    }
    setConsent(data.consent);
    toast.success(
      status === "accepted"
        ? "Personnalisation CIS activée"
        : "Personnalisation CIS désactivée",
    );
  }

  const status = consent?.status ?? null;
  const on = status === "accepted";

  return (
    <div className="flex items-center gap-3 px-3 py-3">
      <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary">
        <Sparkles className="size-[18px]" />
      </span>
      <div className="min-w-0 flex-1 space-y-[3px]">
        <p id="cis-title" className="text-[15px] font-bold">
          Recommandations personnalisées
        </p>
        <p className="text-xs leading-4 text-muted-foreground">
          Utilise tes vues, likes et achats dans Kwetu Shop pour mieux te
          proposer. Jamais tes SMS ni tes autres apps.
        </p>
        {!loaded ? null : status === null ? (
          <p className="text-[11px] font-extrabold text-primary">
            À choisir · active ou laisse désactivé
          </p>
        ) : (
          <p className="text-[11px] text-muted-foreground">
            {on ? "Activé" : "Désactivé"} · politique{" "}
            {consent?.policyVersion ?? policy}
          </p>
        )}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-labelledby="cis-title"
        disabled={busy || !loaded}
        onClick={() =>
          void choose(on ? "withdrawn" : "accepted")
        }
        className={cn(
          "relative h-6 w-11 shrink-0 cursor-pointer rounded-full transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-default disabled:opacity-60",
          on ? "bg-trust" : "bg-[rgba(127,127,140,0.35)]",
        )}
      >
        <span
          className={cn(
            "absolute top-0.5 left-0.5 size-5 rounded-full bg-white shadow transition-transform motion-reduce:transition-none",
            on && "translate-x-5",
          )}
        />
      </button>
    </div>
  );
}
