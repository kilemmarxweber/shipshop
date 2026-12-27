"use client";

import { ChevronLeft } from "lucide-react";
import { usePathname, useRouter } from "next/navigation";
import { cn } from "@/lib/utils";
import { useBackNav, usePageBack } from "@/components/back-nav-context";
import { useI18n } from "@/components/i18n-provider";
import { defaultBackFallback } from "@/lib/back-fallback";

type Props = {
  fallbackHref?: string;
  className?: string;
  onBack?: () => void;
  /** Sur la même ligne qu’un titre (pas pleine largeur) */
  inline?: boolean;
  /** Bouton collé à l'écran pendant le scroll */
  fixed?: boolean;
};

/**
 * Retour in-app partout, par `goBack()` de BackNavProvider : jamais de
 * `history.back()` brut (prod: sortie d’app → reload). `onBack` et
 * `fallbackHref` y sont déclarés, pour que le geste fasse la même chose.
 */
export function BackButton({
  fallbackHref,
  className,
  onBack,
  inline = false,
  fixed = true,
}: Props) {
  const router = useRouter();
  const pathname = usePathname();
  const nav = useBackNav();
  const { t } = useI18n();
  usePageBack({ onBack, fallbackHref });

  function goBack() {
    if (nav?.goBack) {
      nav.goBack(fallbackHref);
      return;
    }
    // Hors provider (edge) : fallback route, jamais history.back()
    router.push(fallbackHref ?? defaultBackFallback(pathname || "/"));
  }

  return (
    <div
      className={cn(
        "flex shrink-0 justify-start",
        fixed &&
          "fixed left-4 top-[calc(env(safe-area-inset-top,0px)+0.75rem)] z-50",
        inline ? "w-auto" : "w-full",
        className,
      )}
    >
      {/* Chevron seul, comme `IconBackButton` dans l'app (cible 44 px). */}
      <button
        type="button"
        onClick={goBack}
        aria-label={t("common.back")}
        className="-ml-2.5 grid size-11 cursor-pointer place-items-center text-foreground transition active:scale-90"
      >
        <ChevronLeft className="size-[26px] drop-shadow-sm" />
      </button>
    </div>
  );
}
