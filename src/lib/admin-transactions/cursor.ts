/**
 * Une seule liste faite de plusieurs tables : ordre par date, puis type, puis
 * identifiant. Chaque table donne ses lignes après le curseur ; les fusionner
 * et garder les premières suffit à paginer sans trou ni doublon.
 */
export type TxKind =
  | "sale"
  | "deposit"
  | "transfer"
  | "withdrawal"
  | "refund"
  | "request"
  | "issue"
  | "service";

export type TxCursor = { at: Date; kind: TxKind; id: string };

export function encodeCursor(row: { at: Date; kind: TxKind; id: string }) {
  return `${row.at.toISOString()}|${row.kind}|${row.id}`;
}

export function decodeCursor(raw: string | null | undefined): TxCursor | null {
  const [at, kind, id] = (raw ?? "").split("|");
  const date = new Date(at ?? "");
  if (!id || !kind || Number.isNaN(date.getTime())) return null;
  return { at: date, kind: kind as TxKind, id };
}

/** Plus récent d'abord. */
export function compareRows(
  a: { at: Date; kind: string; id: string },
  b: { at: Date; kind: string; id: string },
) {
  if (a.at.getTime() !== b.at.getTime()) return b.at.getTime() - a.at.getTime();
  if (a.kind !== b.kind) return a.kind < b.kind ? 1 : -1;
  return a.id === b.id ? 0 : a.id < b.id ? 1 : -1;
}

/** Condition Prisma d'une table : ce qui vient après le curseur dans la liste fusionnée. */
export function afterCursor(cursor: TxCursor | null, kind: TxKind) {
  if (!cursor) return {};
  if (kind < cursor.kind) return { createdAt: { lte: cursor.at } };
  if (kind > cursor.kind) return { createdAt: { lt: cursor.at } };
  return {
    OR: [{ createdAt: { lt: cursor.at } }, { createdAt: cursor.at, id: { lt: cursor.id } }],
  };
}

export function mergePage<T extends { at: Date; kind: TxKind; id: string }>(groups: T[][], limit: number) {
  const rows = groups.flat().sort(compareRows);
  const page = rows.slice(0, limit);
  return {
    rows: page,
    nextCursor: rows.length > limit ? encodeCursor(page[page.length - 1]) : null,
  };
}
