/**
 * Un rapport à imprimer ou à exporter, sans mise en forme : le même contenu
 * donne le classeur Excel (`xlsx.ts`) et la page PDF (`html.ts`).
 */
export type CellKind = "text" | "int" | "money" | "date";

/** `money` : montant en centimes. `date` : un instant. */
export type Cell = string | number | Date | null;

export type Column = { label: string; kind?: CellKind; width?: number };

export type ReportSection = {
  title: string;
  columns: Column[];
  rows: Cell[][];
  note?: string;
};

export type ReportDoc = {
  /** Nom du fichier, sans extension. */
  fileName: string;
  title: string;
  period: string;
  summary: { label: string; value: Cell; kind?: CellKind }[];
  sections: ReportSection[];
  notes: string[];
  generatedAt: Date;
  /** `getTimezoneOffset` de l'appareil : les heures écrites sont les siennes. */
  tz: number;
};

/** L'instant décalé : ses champs UTC donnent l'heure chez l'utilisateur. */
export function localTime(date: Date, tz: number) {
  return new Date(date.getTime() - tz * 60_000);
}

const two = (value: number) => String(value).padStart(2, "0");

export function formatDate(date: Date, tz: number) {
  const d = localTime(date, tz);
  return `${two(d.getUTCDate())}/${two(d.getUTCMonth() + 1)}/${d.getUTCFullYear()} ${two(d.getUTCHours())}:${two(d.getUTCMinutes())}`;
}

/** Milliers séparés par une espace, virgule décimale : sans dépendre de la machine. */
function group(digits: string) {
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, " ");
}

export function formatMoneyValue(cents: number) {
  const [whole, decimals] = (Math.abs(cents) / 100).toFixed(2).split(".");
  return `${cents < 0 ? "-" : ""}${group(whole!)},${decimals}`;
}

export function formatCell(value: Cell, kind: CellKind | undefined, tz: number): string {
  if (value === null || value === "") return "";
  if (value instanceof Date) return formatDate(value, tz);
  if (typeof value === "string") return value;
  if (kind === "money") return formatMoneyValue(value);
  return `${value < 0 ? "-" : ""}${group(String(Math.abs(value)))}`;
}
