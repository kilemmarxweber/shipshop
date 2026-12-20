"use client";

import { cn } from "@/lib/utils";

/** Onglets d'un espace de travail (livreur, partenaire). */
export function WorkTabs<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  /** Nom du groupe pour les lecteurs d'écran. */
  label: string;
  options: readonly { key: T; label: string }[];
  value: T;
  onChange: (key: T) => void;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className="flex gap-0.5 rounded-[14px] border border-[rgba(127,127,140,0.22)] bg-card p-[3px]"
    >
      {options.map((option) => (
        <button
          key={option.key}
          type="button"
          aria-pressed={option.key === value}
          onClick={() => onChange(option.key)}
          className={cn(
            "min-h-[42px] flex-auto cursor-pointer rounded-[11px] px-1 text-[13px] font-extrabold outline-none transition-colors focus-visible:ring-3 focus-visible:ring-ring/50",
            option.key === value
              ? "bg-primary text-primary-foreground"
              : "text-muted-foreground hover:text-foreground",
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}
