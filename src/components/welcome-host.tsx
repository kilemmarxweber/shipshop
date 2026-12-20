"use client";

import { useI18n } from "@/components/i18n-provider";
import { Reveal, SuccessBurst } from "@/components/motion/success-burst";
import { ShipButton } from "@/components/ship-button";
import { FullScreen } from "@/components/ui/full-screen";
import { usePageMediaHold } from "@/lib/page-media-session";
import { closeWelcome, shortName, useWelcome, type Welcome } from "@/lib/welcome";
import { usePathname } from "next/navigation";
import { useState } from "react";

/**
 * Après la création d'un compte : page « Compte créé ! » (effet d'abord, puis
 * le nom et le bouton), comme dans l'app. La page voulue attend dessous : on
 * la retrouve en fermant (accueil, panier, achat en cours…).
 */
export function WelcomeHost() {
  const { t } = useI18n();
  const pathname = usePathname();
  const welcome = useWelcome();
  // Le texte reste affiché pendant le fondu de fermeture.
  const [shown, setShown] = useState<Welcome | null>(null);
  if (welcome && welcome !== shown) setShown(welcome);
  usePageMediaHold(Boolean(welcome));

  const name = shortName(shown?.name ?? "");
  return (
    <FullScreen
      open={Boolean(welcome)}
      onClose={closeWelcome}
      label={t("auth.welcomeTitle")}
    >
      <div className="flex flex-1 flex-col items-center justify-center gap-2.5 text-center">
        <SuccessBurst />
        <Reveal delay={300}>
          <h1 className="font-heading text-[28px] leading-tight font-extrabold tracking-tight">
            {t("auth.welcomeTitle")}
          </h1>
        </Reveal>
        <Reveal delay={1250} className="flex max-w-[360px] flex-col items-center gap-0.5">
          <p className="text-[15px] font-medium text-muted-foreground">
            {t("auth.welcomeLead")}
          </p>
          {name ? (
            <p className="max-w-full truncate text-[17px] font-extrabold text-primary">
              {name}
            </p>
          ) : null}
          {shown?.noPhone ? (
            <p className="mt-2.5 text-[13px] leading-[18px] text-muted-foreground">
              {t("auth.welcomePhoneNote")}
            </p>
          ) : null}
        </Reveal>
      </div>
      <Reveal delay={1550} className="mx-auto w-full max-w-[440px]">
        <ShipButton
          label={pathname === "/" ? t("auth.welcomeCta") : t("auth.welcomeContinue")}
          onClick={closeWelcome}
        />
      </Reveal>
    </FullScreen>
  );
}
