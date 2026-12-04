"use client";

import * as Sentry from "@sentry/nextjs";
import Link from "next/link";
import { useEffect, useState } from "react";

import { FoxEmoji } from "@/components/fox-emoji";
import { Button, buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { errorScreenText, errorText, friendlyError, isOffline } from "@/lib/errors";

/**
 * Écran d'erreur d'une page (port de `AppErrorBoundary` mobile) : renard
 * triste, phrase lisible dans la langue de l'app, « Réessayer » et « Accueil ».
 * Le menu du bas reste affiché : on ne perd pas la navigation.
 */
export default function RouteError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const [{ screen, message }] = useState(() => ({
    screen: errorScreenText(),
    message: isOffline() ? errorText("offline") : friendlyError(error),
  }));

  useEffect(() => {
    Sentry.captureException(error);
  }, [error]);

  return (
    <div className="flex min-h-[60dvh] flex-col items-center justify-center gap-4 px-6 text-center">
      <FoxEmoji motion="sad" className="size-20" alt="" />
      <h1 className="text-lg font-black">{screen.title}</h1>
      <p className="max-w-sm text-sm text-muted-foreground">{message}</p>
      <div className="flex gap-2">
        <Button type="button" className="h-11 min-w-32 font-bold" onClick={() => reset()}>
          {screen.retry}
        </Button>
        <Link href="/" className={cn(buttonVariants({ variant: "outline" }), "h-11 font-bold")}>
          {screen.home}
        </Link>
      </div>
    </div>
  );
}
