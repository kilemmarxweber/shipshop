"use client";

import { useTheme } from "next-themes";
import { useEffect, useRef, useState } from "react";
import { BirthDateDialog } from "@/components/birth-date-dialog";
import { useI18n } from "@/components/i18n-provider";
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

  useEffect(() => {
    if (!userId || appliedFor.current === userId) return;
    appliedFor.current = userId;
    void fetch("/api/profile")
      .then((res) => (res.ok ? res.json() : null))
      .then((json: {
        user?: { locale?: string | null; theme?: string | null };
        needsBirthDate?: boolean;
      } | null) => {
        setBirthDateFor(json?.needsBirthDate ? userId : null);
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

  return userId && birthDateFor === userId ? (
    <BirthDateDialog onDone={() => setBirthDateFor(null)} />
  ) : null;
}
