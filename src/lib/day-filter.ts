/** Filtre par date des courses et des rapports : jours du téléphone. */
export type DayKey = "all" | "today" | "yesterday" | "7d" | "30d" | "90d" | "day" | "range";
export type DayFilter = {
  key: DayKey;
  /** Jour choisi (« 2026-12-19 »), avec `key: "day"`. */
  day?: string;
  /** Premier et dernier jour, tous deux compris, avec `key: "range"`. */
  from?: string;
  to?: string;
};

export const ALL_DAYS: DayFilter = { key: "all" };

/** Choix des écrans de rapport : un jour, puis une période voulue. */
export const REPORT_DAYS: readonly DayKey[] = ["today", "yesterday", "day", "range", "30d", "90d", "all"];

/** Au-delà, les graphiques d'une période libre se lisent par mois. */
export const DAILY_MAX_DAYS = 92;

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
    case "90d":
      return { from: at(-89), to: at(1) };
    case "day": {
      if (!filter.day) return { from: null, to: null };
      const day = dayFromIso(filter.day);
      return { from: day, to: at(1, day) };
    }
    case "range": {
      let first = filter.from ?? filter.to;
      let last = filter.to ?? filter.from;
      if (!first || !last) return { from: null, to: null };
      // Dates « AAAA-MM-JJ » : l'ordre du texte est celui du calendrier.
      if (first > last) [first, last] = [last, first];
      return { from: dayFromIso(first), to: at(1, dayFromIso(last)) };
    }
    default:
      return { from: null, to: null };
  }
}

/** Un seul jour : aujourd'hui, hier, une date, ou une période d'un jour. */
export function isOneDay(filter: DayFilter) {
  if (filter.key === "range") {
    return Boolean(filter.from ?? filter.to) && (filter.from ?? filter.to) === (filter.to ?? filter.from);
  }
  return filter.key === "today" || filter.key === "yesterday" || filter.key === "day";
}

/** Vrai si le graphique de cette période est par mois. */
export function isByMonth(filter: DayFilter) {
  if (filter.key === "all") return true;
  if (filter.key !== "range") return false;
  const { from, to } = dayRange(filter);
  return Boolean(from && to) && Math.round((to!.getTime() - from!.getTime()) / 86_400_000) > DAILY_MAX_DAYS;
}

/**
 * Paramètres d'un rapport. Toujours avec le décalage de l'appareil : un seul
 * jour commence à minuit ici, et les heures d'achat sont celles d'ici, pas
 * celles du serveur.
 */
export function reportQuery(filter: DayFilter, now = new Date()) {
  if (filter.key === "range" && !isOneDay(filter)) {
    const { from, to } = dayRange(filter, now);
    if (from && to) {
      const last = new Date(to.getFullYear(), to.getMonth(), to.getDate() - 1);
      return `period=range&from=${dayIso(from)}&to=${dayIso(last)}&tz=${now.getTimezoneOffset()}`;
    }
  }
  if (!isOneDay(filter)) return `period=${filter.key}&tz=${now.getTimezoneOffset()}`;
  const day = dayRange(filter, now).from ?? now;
  return `period=day&day=${dayIso(day)}&tz=${day.getTimezoneOffset()}`;
}

export function inDayRange(iso: string | null | undefined, filter: DayFilter) {
  const { from, to } = dayRange(filter);
  if (!from && !to) return true;
  const time = iso ? new Date(iso).getTime() : Number.NaN;
  if (Number.isNaN(time)) return false;
  return (!from || time >= from.getTime()) && (!to || time < to.getTime());
}

function shortDate(date: Date) {
  return date.toLocaleDateString("fr-FR", { day: "numeric", month: "short", year: "numeric" });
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
    case "90d":
      return "sur 90 jours";
    case "day":
      return filter.day ? `le ${shortDate(dayFromIso(filter.day))}` : "";
    case "range": {
      const { from, to } = dayRange(filter);
      if (!from || !to) return "";
      const last = new Date(to.getFullYear(), to.getMonth(), to.getDate() - 1);
      return isOneDay(filter) ? `le ${shortDate(from)}` : `du ${shortDate(from)} au ${shortDate(last)}`;
    }
    default:
      return "";
  }
}
