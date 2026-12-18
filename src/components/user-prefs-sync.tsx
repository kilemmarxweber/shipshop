"use client";

import { useTheme } from "next-themes";
import { useEffect, useRef, useState } from "react";
import { BirthDateDialog } from "@/components/birth-date-dialog";
import { useI18n } from "@/components/i18n-provider";
import { TermsDialog } from "@/components/terms-dialog";
import { authClient } from "@/lib/auth-client";
import { isUserLocale, takeGuestLocale } from "@/lib/user-locale";
import { isUserTheme } from "@/lib/user-theme";

export function UserPrefsSync() {
  const { data: session } = authClient.useSession();
  const userId = session?.user?.id;
  const { setTheme } = useTheme();
  const { locale, setLocale } = useI18n();
  const appliedFor = useRef<string | null>(null);
  /** Compte à qui il reste à demander la date de naissance. */
  const [birthDateFor, setBirthDateFor] = useState<string | null>(null);
  /** CGU à faire accepter (ancien compte ou nouvelle version). */
  const [termsFor, setTermsFor] = useState<{
    userId: string;
    current: string;
    accepted: string | null;
  } | null>(null);

  useEffect(() => {
    if (!userId || appliedFor.current === userId) return;
    appliedFor.current = userId;
    void fetch("/api/profile")
      .then((res) => (res.ok ? res.json() : null))
      .then((json: {
        user?: { locale?: string | null; theme?: string | null };
        needsBirthDate?: boolean;
        needsTerms?: boolean;
        terms?: { current: string; accepted: string | null };
      } | null) => {
        setBirthDateFor(json?.needsBirthDate ? userId : null);
        setTermsFor(
          json?.needsTerms && json.terms
            ? { userId, current: json.terms.current, accepted: json.terms.accepted }
            : null,
        );
        const remoteLocale = json?.user?.locale;
        const remoteTheme = json?.user?.theme;
        // Langue choisie juste avant de se connecter : elle gagne et devient
        // celle du compte.
        const guestLocale = takeGuestLocale();
        if (guestLocale) {
          if (guestLocale !== remoteLocale) setLocale(guestLocale, true);
        } else if (isUserLocale(remoteLocale) && remoteLocale !== locale) {
          setLocale(remoteLocale, false);
        }
        if (isUserTheme(remoteTheme)) {
          setTheme(remoteTheme);
        }
      })
      .catch(() => {});
  }, [userId, locale, setLocale, setTheme]);

  useEffect(() => {
    if (!userId) appliedFor.current = null;
  }, [userId]);

  if (!userId) return null;
  // Une question à la fois : la date de naissance d'abord, puis les CGU.
  if (birthDateFor === userId) {
    return <BirthDateDialog onDone={() => setBirthDateFor(null)} />;
  }
  if (termsFor?.userId === userId) {
    return (
      <TermsDialog
        current={termsFor.current}
        alreadyAccepted={Boolean(termsFor.accepted)}
        onDone={() => setTermsFor(null)}
      />
    );
  }
  return null;
}
