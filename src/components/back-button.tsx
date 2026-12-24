"use client";

import { ChevronLeft } from "lucide-react";
import { usePathname, useRouter } from "next/navigation";
import { cn } from "@/lib/utils";
import { useBackNav } from "@/components/back-nav-context";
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
 * Retour in-app partout.
 * - Pas de `history.length` / `router.back()` bruts (prod: sortie d’app → reload).
 * - Utilise la pile session + `router.push` via BackNavProvider.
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

  function goBack() {
    if (onBack) {
      onBack();
      return;
    }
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
