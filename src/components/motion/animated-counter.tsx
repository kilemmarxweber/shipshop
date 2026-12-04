"use client";

import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";

/**
 * Nombre qui glisse vers le haut quand il augmente, vers le bas quand il
 * baisse (port de `AnimatedCounter` mobile). `format` affiche la valeur.
 */
export function AnimatedCounter({
  value,
  format = (n) => String(n),
  className,
}: {
  value: number;
  format?: (n: number) => string;
  className?: string;
}) {
  const prev = useRef(value);
  const [dir, setDir] = useState<{ key: number; up: boolean } | null>(null);

  useEffect(() => {
    if (value === prev.current) return;
    const up = value > prev.current;
    prev.current = value;
    const frame = requestAnimationFrame(() => setDir((d) => ({ key: (d?.key ?? 0) + 1, up })));
    return () => cancelAnimationFrame(frame);
  }, [value]);

  return (
    <span className={cn("inline-flex overflow-hidden tabular-nums", className)}>
      <span
        key={dir?.key ?? 0}
        className={cn("inline-block", dir && (dir.up ? "ss-count-up" : "ss-count-down"))}
      >
        {format(value)}
      </span>
    </span>
  );
}

/** Ajoute `.ss-bump` (rebond) à chaque hausse de `value` : pastilles panier / non lus. */
export function useBumpOnIncrease(value: number) {
  const prev = useRef(value);
  const [bump, setBump] = useState(0);
  useEffect(() => {
    const up = value > prev.current;
    prev.current = value;
    if (!up) return;
    const frame = requestAnimationFrame(() => setBump((n) => n + 1));
    return () => cancelAnimationFrame(frame);
  }, [value]);
  return { key: bump, className: bump > 0 ? "ss-bump" : "" };
}
