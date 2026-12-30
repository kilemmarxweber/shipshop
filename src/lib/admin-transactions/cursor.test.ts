import assert from "node:assert/strict";
import { afterCursor, compareRows, decodeCursor, encodeCursor, mergePage, type TxKind } from "./cursor";

type Row = { at: Date; kind: TxKind; id: string };

const kinds: TxKind[] = ["sale", "deposit", "refund", "service", "request"];
const all: Row[] = [];
for (let i = 0; i < 40; i += 1) {
  // Beaucoup de dates identiques : les égalités doivent se départager.
  all.push({ at: new Date(2026, 0, 1 + (i % 4)), kind: kinds[i % kinds.length], id: `id${String(i).padStart(2, "0")}` });
}

/** Ce que ferait Prisma avec la condition rendue par afterCursor. */
function query(kind: TxKind, cursorRaw: string | null, take: number) {
  const cursor = decodeCursor(cursorRaw);
  const where = afterCursor(cursor, kind) as {
    createdAt?: { lt?: Date; lte?: Date };
    OR?: unknown[];
  };
  return all
    .filter((r) => r.kind === kind)
    .filter((r) => {
      if (!cursor) return true;
      if (where.OR) return r.at < cursor.at || (r.at.getTime() === cursor.at.getTime() && r.id < cursor.id);
      if (where.createdAt?.lte) return r.at <= where.createdAt.lte;
      return r.at < where.createdAt!.lt!;
    })
    .sort(compareRows)
    .slice(0, take);
}

// Page après page : chaque ligne une fois, dans l'ordre.
{
  const seen: Row[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < 20; page += 1) {
    const out: { rows: Row[]; nextCursor: string | null } = mergePage(
      kinds.map((kind) => query(kind, cursor, 8)),
      7,
    );
    seen.push(...out.rows);
    cursor = out.nextCursor;
    if (!cursor) break;
  }
  assert.equal(seen.length, all.length);
  assert.deepEqual(seen.map((r) => r.id), [...all].sort(compareRows).map((r) => r.id));
}

assert.equal(decodeCursor("n'importe quoi"), null);
assert.equal(decodeCursor(null), null);
assert.equal(decodeCursor(encodeCursor(all[3]))?.id, all[3].id);

console.log("admin-transactions cursor: ok");
