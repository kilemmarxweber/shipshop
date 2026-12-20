/** Filtre par date des courses : jours du téléphone, envoyés en instants. */
export type DayKey = "all" | "today" | "yesterday" | "7d" | "30d" | "day";
export type DayFilter = {
  key: DayKey;
  /** Jour choisi (« 2026-12-19 »), avec `key: "day"`. */
  day?: string;
};

export const ALL_DAYS: DayFilter = { key: "all" };

/** « 2026-12-19 » dans le fuseau du téléphone. */
export function dayIso(date: Date) {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function dayFromIso(iso: string) {
  const [year, month, day] = iso.split("-").map(Number);
  return new Date(year, month - 1, day);
}

/** Bornes : `from` inclus, `to` exclu. Null : pas de limite. */
export function dayRange(filter: DayFilter, now = new Date()) {
  const at = (offset: number, base = now) =>
    new Date(base.getFullYear(), base.getMonth(), base.getDate() + offset);
  switch (filter.key) {
    case "today":
      return { from: at(0), to: at(1) };
    case "yesterday":
      return { from: at(-1), to: at(0) };
    case "7d":
      return { from: at(-6), to: at(1) };
    case "30d":
      return { from: at(-29), to: at(1) };
    case "day": {
      if (!filter.day) return { from: null, to: null };
      const day = dayFromIso(filter.day);
      return { from: day, to: at(1, day) };
    }
    default:
      return { from: null, to: null };
  }
}

export function inDayRange(iso: string | null | undefined, filter: DayFilter) {
  const { from, to } = dayRange(filter);
  if (!from && !to) return true;
  const time = iso ? new Date(iso).getTime() : Number.NaN;
  if (Number.isNaN(time)) return false;
  return (!from || time >= from.getTime()) && (!to || time < to.getTime());
}

/** Suite de phrase : « aujourd'hui », « le 12 déc. 2026 »… Vide pour « Tout ». */
export function dayFilterText(filter: DayFilter) {
  switch (filter.key) {
    case "today":
      return "aujourd’hui";
    case "yesterday":
      return "hier";
    case "7d":
      return "sur 7 jours";
    case "30d":
      return "sur 30 jours";
    case "day":
      return filter.day
        ? `le ${dayFromIso(filter.day).toLocaleDateString("fr-FR", { day: "numeric", month: "short", year: "numeric" })}`
        : "";
    default:
      return "";
  }
}
