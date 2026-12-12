"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { BirthDateField } from "@/components/birth-date-field";
import { useI18n } from "@/components/i18n-provider";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { parseBirthDate } from "@/lib/age";
import { authClient } from "@/lib/auth-client";
import { mapAuthError } from "@/lib/auth-errors";
import { useDeviceCountryIso } from "@/lib/device-country";
import { fetchJson } from "@/lib/fetch-json";

/** Pages qui restent lisibles sans répondre (connexion, textes légaux). */
const OPEN_PATHS = ["/auth", "/legal"];

/**
 * Question obligatoire pour les comptes sans date de naissance (anciens
 * comptes, Google, TikTok…). Ne se ferme qu'avec une réponse ou en se
 * déconnectant.
 */
export function BirthDateDialog({ onDone }: { onDone: () => void }) {
  const { t } = useI18n();
  const pathname = usePathname();
  const country = useDeviceCountryIso();
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!parseBirthDate(value)) {
      toast.error(t("auth.birthDateInvalid"));
      return;
    }
    setBusy(true);
    const { res, data } = await fetchJson<{ error?: string; code?: string }>(
      "/api/account/birth-date",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dateOfBirth: value, country }),
      },
    );
    setBusy(false);
    // Déjà répondu sur un autre appareil : rien de plus à demander.
    if (res.ok || data?.code === "BIRTHDATE_LOCKED") {
      onDone();
      return;
    }
    if (data?.code === "AGE_TOO_YOUNG") {
      setRefused(true);
      return;
    }
    toast.error(
      mapAuthError(
        { code: data?.code, message: data?.error },
        t,
        t("auth.birthDateFailed"),
      ),
    );
  }

  const open = !OPEN_PATHS.some(
    (path) => pathname === path || pathname.startsWith(`${path}/`),
  );

  return (
    <Dialog open={open}>
      <DialogContent showCloseButton={false} className="gap-4 p-5">
        <div className="space-y-2">
          <DialogTitle className="text-lg font-bold">
            {t("auth.birthDateTitle")}
          </DialogTitle>
          <DialogDescription>
            {refused ? t("auth.ageTooYoung") : t("auth.birthDateText")}
          </DialogDescription>
        </div>
        {refused ? (
          <Link
            href="/legal/suppression-donnees"
            className="text-sm font-semibold text-primary underline"
          >
            {t("auth.deleteMyData")}
          </Link>
        ) : (
          <form onSubmit={submit} className="space-y-4" noValidate>
            <BirthDateField
              id="account-birth-date"
              value={value}
              onChange={setValue}
            />
            <Button
              type="submit"
              disabled={busy || !value}
              className="h-11 w-full font-bold"
            >
              {busy ? t("auth.birthDateSaving") : t("auth.birthDateSave")}
            </Button>
          </form>
        )}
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
  );
}
