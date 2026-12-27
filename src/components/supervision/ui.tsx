"use client";

export const field = "w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm";
export const button = "inline-flex min-h-9 items-center justify-center rounded-lg border border-border px-3 text-xs font-semibold disabled:opacity-50";
export const primary = "inline-flex min-h-9 items-center justify-center rounded-lg bg-primary px-3 text-xs font-semibold text-primary-foreground disabled:opacity-50";
export const card = "rounded-2xl border border-border bg-surface p-3";

export const when = (value: string | null | undefined) =>
  value ? new Date(value).toLocaleString("fr-FR", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "—";

export function Chips<T extends string>({ label, options, value, onChange }: {
  label: string;
  options: readonly (readonly [T, string])[];
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <div role="tablist" aria-label={label} className="flex flex-wrap gap-1.5">
      {options.map(([key, text]) => (
        <button key={key} type="button" role="tab" aria-selected={key === value} onClick={() => onChange(key)} className={key === value ? primary : button}>
          {text}
        </button>
      ))}
    </div>
  );
}
