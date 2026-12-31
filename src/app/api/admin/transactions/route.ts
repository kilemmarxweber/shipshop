import { NextResponse } from "next/server";
import { decodeCursor } from "@/lib/admin-transactions/cursor";
import {
  TX_TYPES,
  listTransactions,
  transactionCounters,
  type TxState,
  type TxType,
} from "@/lib/admin-transactions/list";
import { prisma, withDbRetry } from "@/lib/prisma";
import { parsePeriod, periodStart } from "@/lib/reports";
import { requirePlatformSession } from "@/lib/tickets/auth";

/** « 2026-12-30 » : ce jour-là, à minuit. */
function day(raw: string | null, plus = 0) {
  if (!raw || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) return null;
  const [y, m, d] = raw.split("-").map(Number);
  return new Date(y, m - 1, d + plus);
}

/** Transactions des boutiques : réservé à l'équipe Kuetu Shop. */
export async function GET(req: Request) {
  const auth = await requirePlatformSession();
  if (auth.error) return auth.error;
  const params = new URL(req.url).searchParams;
  const type = (TX_TYPES as readonly string[]).includes(params.get("type") ?? "")
    ? (params.get("type") as TxType)
    : "all";
  const state = ["pending", "done", "failed"].includes(params.get("state") ?? "")
    ? (params.get("state") as TxState)
    : "all";
  const period = params.get("period");
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  // Des dates choisies remplacent la période.
  const chosen = { from: day(params.get("from")), to: day(params.get("to"), 1) };
  const from = chosen.from ?? (chosen.to ? null : period === "today" ? today : periodStart(parsePeriod(period)));
  const cursor = decodeCursor(params.get("cursor"));

  try {
    const [page, counters, shops] = await Promise.all([
      listTransactions({
        type,
        state,
        shopId: params.get("shopId") || null,
        from,
        to: chosen.to,
        cursor,
        limit: 30,
      }),
      // Première page seulement : la suite ne change ni les compteurs ni les boutiques.
      cursor ? null : transactionCounters(),
      cursor
        ? null
        : withDbRetry(() => prisma.shop.findMany({ select: { id: true, name: true }, orderBy: { name: "asc" } })),
    ]);
    return NextResponse.json({ ...page, counters, shops });
  } catch (error) {
    console.error("[admin-transactions]", error);
    return NextResponse.json({ error: "Suivi indisponible pour le moment." }, { status: 500 });
  }
}
