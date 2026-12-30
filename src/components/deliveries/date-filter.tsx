"use client";

import { useState } from "react";
import { Chips } from "@/components/shop-users/ui";
import { dayIso, type DayFilter, type DayKey } from "@/lib/day-filter";

const LABELS: Record<DayKey, string> = {
  all: "Tout",
  today: "Aujourd’hui",
  yesterday: "Hier",
  "7d": "7 jours",
  "30d": "30 jours",
  "90d": "90 jours",
  day: "Autre date",
  range: "Période",
};
const DEFAULT_KEYS: readonly DayKey[] = ["all", "today", "yesterday", "7d", "30d", "day"];

const FIELD =
  "min-h-11 w-full rounded-[14px] border border-[rgba(127,127,140,0.22)] bg-card px-3.5 text-base font-bold outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:[color-scheme:dark]";

/** « Du … au … » : le rapport suit dès que les deux dates sont complètes. */
function RangeInputs({
  value,
  today,
  onChange,
}: {
  value: DayFilter;
  today: string;
  onChange: (next: DayFilter) => void;
}) {
  const [draft, setDraft] = useState({ from: value.from ?? "", to: value.to ?? "" });
  function edit(next: typeof draft) {
    setDraft(next);
    // En cours de frappe, l'année est incomplète (« 0002 ») : on attend.
    if (next.from >= "2000" && next.to >= "2000") onChange({ key: "range", ...next });
  }
  return (
    <div className="flex flex-wrap gap-2">
      {(
        [
          ["from", "Du"],
          ["to", "Au"],
        ] as const
      ).map(([side, label]) => (
        <label key={side} className="flex flex-1 items-center gap-2 text-xs font-bold sm:flex-none">
          {label}
          <input
            type="date"
            max={today}
            value={draft[side]}
            onChange={(event) => edit({ ...draft, [side]: event.target.value })}
            className={`${FIELD} sm:w-48`}
          />
        </label>
      ))}
    </div>
  );
}

/** Filtre par date : raccourcis, un champ pour un jour et deux pour une période. */
export function DateFilter({
  value,
  onChange,
  keys = DEFAULT_KEYS,
  wrap,
}: {
  value: DayFilter;
  onChange: (next: DayFilter) => void;
  keys?: readonly DayKey[];
  wrap?: boolean;
}) {
  const today = dayIso(new Date());
  /** « Période » s'ouvre sur les sept derniers jours, à ajuster. */
  function pick(key: DayKey) {
    if (key === "day") return onChange({ key, day: value.day ?? today });
    if (key !== "range") return onChange({ key });
    const start = new Date();
    start.setDate(start.getDate() - 6);
    onChange({ key, from: value.from ?? dayIso(start), to: value.to ?? today });
  }
  return (
    <>
      <Chips
        label="Date"
        wrap={wrap}
        options={keys.map((key) => ({ key, label: LABELS[key] }))}
        value={value.key}
        onChange={pick}
      />
      {value.key === "range" ? <RangeInputs value={value} today={today} onChange={onChange} /> : null}
      {value.key === "day" ? (
        <input
          type="date"
          aria-label="Jour à afficher"
          max={today}
          value={value.day ?? ""}
          onChange={(event) => onChange({ key: "day", day: event.target.value || undefined })}
          className={`${FIELD} sm:w-56`}
        />
      ) : null}
    </>
  );
}
