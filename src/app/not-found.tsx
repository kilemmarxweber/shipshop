import type { Metadata } from "next";
import Link from "next/link";
import { cookies } from "next/headers";

import { buttonVariants } from "@/components/ui/button";
import { errorScreenText, errorText } from "@/lib/errors";
import { USER_LOCALE_COOKIE, normalizeUserLocale } from "@/lib/user-locale";
import { cn } from "@/lib/utils";

const TITLE = { fr: "Page introuvable", en: "Page not found", pt: "Página não encontrada" };

export const metadata: Metadata = { title: "Page introuvable · Kwetu Shop" };

/** Adresse inconnue ou `notFound()` : écran dans la langue de l'app. */
export default async function NotFound() {
  const locale = normalizeUserLocale((await cookies()).get(USER_LOCALE_COOKIE)?.value);
  return (
    <div className="flex min-h-[60dvh] flex-col items-center justify-center gap-4 px-6 text-center">
      <p className="font-heading text-4xl font-black text-muted-foreground">404</p>
      <h1 className="text-lg font-black">{TITLE[locale]}</h1>
      <p className="max-w-sm text-sm text-muted-foreground">{errorText("notFound", locale)}</p>
      <Link href="/" className={cn(buttonVariants(), "h-11 min-w-32 font-bold")}>
        {errorScreenText(locale).home}
      </Link>
    </div>
  );
}
