/**
 * Période libre d'un rapport : `period=range&from=2026-12-01&to=2026-12-15&tz=-60`.
 * Les deux jours sont compris, de minuit à minuit chez l'utilisateur (`tz` :
 * `getTimezoneOffset` de son appareil).
 */
const DEFAULT_TZ = -60;

function midnightUtc(raw: string | null) {
  if (!raw || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) return null;
  const date = new Date(`${raw}T00:00:00Z`);
  // « 2026-02-30 » n'existe pas : Date le reporterait en mars.
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(raw) ? date : null;
}

const word = (date: Date) =>
  date.toLocaleDateString("fr-FR", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" });

/** `to` est exclu. Null : pas une période libre lisible. */
export function customRange(params: URLSearchParams) {
  if (params.get("period") !== "range") return null;
  let first = midnightUtc(params.get("from"));
  let last = midnightUtc(params.get("to"));
  if (!first || !last) return null;
  if (first > last) [first, last] = [last, first];
  const raw = params.get("tz");
  const tz = raw && Number.isInteger(Number(raw)) && Math.abs(Number(raw)) <= 840 ? Number(raw) : DEFAULT_TZ;
  return {
    from: new Date(first.getTime() + tz * 60_000),
    to: new Date(last.getTime() + 86_400_000 + tz * 60_000),
    label: first.getTime() === last.getTime() ? `le ${word(first)}` : `du ${word(first)} au ${word(last)}`,
  };
}
