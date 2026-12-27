"use client";

import { ConfirmHost } from "@/components/confirm-host";
import { I18nProvider } from "@/components/i18n-provider";
import { ThemeProvider } from "@/components/theme-provider";
import { UserPrefsSync } from "@/components/user-prefs-sync";
import { WelcomeHost } from "@/components/welcome-host";
import { Toaster } from "@/components/ui/sonner";
import { PinPromptHost } from "@/components/wallet/pin-prompt-host";
import { LiveNotificationListener } from "@/components/live-notification-listener";
import type { UserLocale } from "@/lib/user-locale";

export function Providers({
  children,
  initialLocale,
}: {
  children: React.ReactNode;
  initialLocale: UserLocale;
}) {
  return (
    <ThemeProvider
      attribute="class"
      defaultTheme="dark"
      enableSystem={false}
      disableTransitionOnChange
    >
      <I18nProvider initialLocale={initialLocale}>
        <UserPrefsSync />
        <LiveNotificationListener />
        {children}
        <WelcomeHost />
        <PinPromptHost />
        <ConfirmHost />
        <Toaster position="top-center" richColors />
      </I18nProvider>
    </ThemeProvider>
  );
}
