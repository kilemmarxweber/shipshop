"use client";

import { FileText } from "lucide-react";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";

import { useI18n } from "@/components/i18n-provider";
import {
  formatTermsDate,
  TermsSheet,
  useTermsDoc,
} from "@/components/terms-consent";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { authClient } from "@/lib/auth-client";
import { fetchJson } from "@/lib/fetch-json";

/** Pages qui restent lisibles sans répondre (connexion, textes légaux). */
const OPEN_PATHS = ["/auth", "/legal"];

/**
 * CGU à accepter : ancien compte (avant l'enregistrement de l'acceptation)
 * ou nouvelle version publiée. Ne se ferme qu'en acceptant ou en se
 * déconnectant ; « Lire les CGU » ouvre le texte complet.
 */
export function TermsDialog({
  current,
  alreadyAccepted,
  onDone,
}: {
  /** Version en vigueur selon /api/profile (si le texte ne charge pas). */
  current: string;
  /** Une version plus ancienne a déjà été acceptée : « Nos CGU ont changé ». */
  alreadyAccepted: boolean;
  onDone: () => void;
}) {
  const { t, locale } = useI18n();
  const pathname = usePathname();
  const [reading, setReading] = useState(false);
  const [busy, setBusy] = useState(false);
  const { doc } = useTermsDoc("cgu", true);
  const version = doc?.version ?? current;

  async function accept() {
    setBusy(true);
    const { res, data } = await fetchJson<{ code?: string }>(
      "/api/account/terms",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ version }),
      },
    );
    setBusy(false);
    if (res.ok) {
      setReading(false);
      onDone();
      return;
    }
    if (data?.code === "TERMS_OUTDATED") {
      // Le texte affiché est périmé : recharger la page relit la version
      // en vigueur.
      toast.error(t("auth.termsOutdated"));
      window.location.reload();
      return;
    }
    toast.error(t("auth.termsAcceptFailed"));
  }

  const blocked = !OPEN_PATHS.some(
    (path) => pathname === path || pathname.startsWith(`${path}/`),
  );
  const text = (alreadyAccepted ? t("auth.termsUpdateText") : t("auth.termsFirstText"))
    .replace("{v}", version)
    .replace("{date}", doc ? formatTermsDate(doc.updatedAt, locale) : "…");

  return (
    <>
      {/* Pendant la lecture, la fenêtre laisse la place au tiroir. */}
      <Dialog open={blocked && !reading}>
        <DialogContent showCloseButton={false} className="gap-4 p-5">
          <div className="space-y-2">
            <span className="grid size-11 place-items-center rounded-full bg-trust/15 text-trust">
              <FileText className="size-5" />
            </span>
            <DialogTitle className="text-lg font-bold">
              {alreadyAccepted
                ? t("auth.termsUpdateTitle")
                : t("auth.termsFirstTitle")}
            </DialogTitle>
            <DialogDescription>{text}</DialogDescription>
          </div>
          <Button
            type="button"
            disabled={busy}
            onClick={() => void accept()}
            className="h-11 w-full font-bold"
          >
            {busy ? t("auth.termsAccepting") : t("auth.termsAcceptNow")}
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            onClick={() => setReading(true)}
            className="h-11 w-full font-semibold"
          >
            <FileText className="size-4" />
            {t("auth.termsReadAction")}
          </Button>
          <Button
            type="button"
            variant="ghost"
            className="h-11 w-full"
            onClick={() => void authClient.signOut()}
          >
            {t("auth.signOut")}
          </Button>
        </DialogContent>
      </Dialog>
      <TermsSheet
        open={blocked && reading}
        onOpenChange={(next) => {
          if (!next) setReading(false);
        }}
        onAccept={() => void accept()}
      />
    </>
  );
}
