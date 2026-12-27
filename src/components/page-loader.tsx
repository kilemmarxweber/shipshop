"use client";

import { cn } from "@/lib/utils";

type Props = {
  className?: string;
  label?: string;
  fullScreen?: boolean;
};

/** Chargement de page : un petit cercle qui tourne, comme dans l'app. */
export function PageLoader({
  className,
  label,
  fullScreen = false,
}: Props) {
  const aria = label ?? "Chargement";

  return (
    <div
      className={cn(
        "ss-page-loader flex flex-col items-center justify-center gap-3 text-muted-foreground",
        fullScreen ? "min-h-full flex-1" : "min-h-[12rem] flex-1",
        className,
      )}
      role="status"
      aria-live="polite"
      aria-label={aria}
    >
      <span
        className="size-8 animate-spin rounded-full border-[3px] border-primary/20 border-t-primary [animation-duration:0.7s]"
        aria-hidden
      />
      {label ? <p className="text-xs">{label}</p> : null}
    </div>
  );
}
