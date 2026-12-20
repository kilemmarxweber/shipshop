"use client";

import { Chips } from "@/components/shop-users/ui";
import { dayIso, type DayFilter, type DayKey } from "@/lib/day-filter";

const OPTIONS = [
  { key: "all", label: "Tout" },
  { key: "today", label: "Aujourd’hui" },
  { key: "yesterday", label: "Hier" },
  { key: "7d", label: "7 jours" },
  { key: "30d", label: "30 jours" },
  { key: "day", label: "Autre date" },
] as const satisfies readonly { key: DayKey; label: string }[];

/** Filtre par date : raccourcis, et un champ pour un jour précis. */
export function DateFilter({
  value,
  onChange,
}: {
  value: DayFilter;
  onChange: (next: DayFilter) => void;
}) {
  const today = dayIso(new Date());
  return (
    <>
      <Chips
        label="Date"
        options={OPTIONS}
        value={value.key}
        onChange={(key) => onChange(key === "day" ? { key, day: value.day ?? today } : { key })}
      />
      {value.key === "day" ? (
        <input
          type="date"
          aria-label="Jour à afficher"
          max={today}
          value={value.day ?? ""}
          onChange={(event) => onChange({ key: "day", day: event.target.value || undefined })}
          className="min-h-11 w-full rounded-[14px] border border-[rgba(127,127,140,0.22)] bg-card px-3.5 text-base font-bold outline-none focus-visible:ring-3 focus-visible:ring-ring/50 sm:w-56 dark:[color-scheme:dark]"
        />
      ) : null}
    </>
  );
}
