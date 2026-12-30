"use client";

import { cn } from "@/lib/utils";
import { useState } from "react";

export type BarSeries = { label: string; className: string };
export type BarPoint = { key: string; label: string; values: number[]; note?: string };

/** Teintes validées pour daltoniens, clair puis sombre (ordre fixe). */
export const BAR_COLORS = [
  "bg-[#257de0] dark:bg-[#338ced]",
  "bg-[#f47230] dark:bg-[#e76624]",
  "bg-[#00b894] dark:bg-[#00a888]",
  "bg-[#f2a600] dark:bg-[#d28e05]",
  "bg-[#ee7fac] dark:bg-[#e24d8b]",
  "bg-[#008a17] dark:bg-[#0aac23]",
  "bg-muted-foreground/60",
];

/** États : toujours accompagnés d'un libellé, jamais la couleur seule. */
export const STATUS_BAR_COLORS = {
  done: "bg-[#0aac23]",
  pending: "bg-[#fbb315]",
  lost: "bg-[#dc3c3d]",
};

const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);

export function StackedBars({
  data,
  series,
  format,
  empty,
}: {
  data: BarPoint[];
  series: BarSeries[];
  format: (value: number) => string;
  empty: string;
}) {
  const [active, setActive] = useState<number | null>(null);
  const max = Math.max(0, ...data.map((point) => sum(point.values)));
  // Seules les familles présentes sur la période figurent dans la légende.
  const shown = series.map((_, i) => i).filter((i) => data.some((p) => p.values[i] > 0));

  if (max <= 0) {
    return <p className="py-8 text-center text-xs text-muted-foreground">{empty}</p>;
  }

  const point = active == null ? null : data[active];
  const totals = shown.map((i) => sum(data.map((p) => p.values[i])));

  return (
    <div>
      <p className="min-h-8 text-[11px] text-muted-foreground" aria-live="polite">
        {point ? (
          <>
            <span className="font-bold text-foreground">
              {point.label} · {format(sum(point.values))}
            </span>
            {shown
              .filter((i) => point.values[i] > 0)
              .map((i) => ` · ${series[i].label} ${format(point.values[i])}`)}
            {point.note ? ` · ${point.note}` : ""}
          </>
        ) : (
          `Maximum ${format(max)} · survolez une barre pour le détail`
        )}
      </p>
      <div
        className="flex h-36 items-end gap-px border-b border-border sm:gap-0.5"
        onMouseLeave={() => setActive(null)}
      >
        {data.map((p, index) => (
          <button
            key={p.key}
            type="button"
            aria-label={`${p.label} : ${format(sum(p.values))}`}
            onMouseEnter={() => setActive(index)}
            onFocus={() => setActive(index)}
            onClick={() => setActive(index)}
            className={cn(
              "flex h-full min-w-0 flex-1 flex-col-reverse items-center gap-px rounded-t-sm",
              active === index && "bg-foreground/5",
            )}
          >
            {shown
              .filter((i) => p.values[i] > 0)
              .map((i) => (
                <span
                  key={i}
                  className={cn("w-full max-w-8 shrink-0 last:rounded-t", series[i].className)}
                  style={{ height: `${Math.max(1, (p.values[i] / max) * 100)}%` }}
                />
              ))}
          </button>
        ))}
      </div>
      <div className="mt-1 flex justify-between text-[10px] text-muted-foreground">
        <span>{data[0]?.label}</span>
        {data.length > 4 ? <span>{data[Math.floor((data.length - 1) / 2)]?.label}</span> : null}
        {data.length > 1 ? <span>{data.at(-1)?.label}</span> : null}
      </div>
      <ul className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[11px]">
        {shown.map((i, n) => (
          <li key={i} className="flex items-center gap-1.5">
            <span className={cn("size-2.5 rounded-sm", series[i].className)} />
            {series[i].label}
            <span className="font-bold">{format(totals[n])}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
