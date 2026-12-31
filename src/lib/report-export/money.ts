/** « Paiements » (écritures de portefeuille) et « Suivi des transactions ». */
import { decodeCursor } from "@/lib/admin-transactions/cursor";
import { listTransactions, type TxState, type TxType } from "@/lib/admin-transactions/list";
import {
  isOperationGroup,
  OPERATION_GROUPS,
  operationLabel,
  operationOutgoing,
} from "@/lib/payments/admin-operations";
import { prisma, withDbRetry } from "@/lib/prisma";
import { statusWord } from "@/lib/status-words";
import type { Cell, ReportDoc } from "./doc";
import type { ExportRange } from "./range";

const ROW_LIMIT = 10_000;

const PROVIDERS: Record<string, string> = {
  MPESA: "M-Pesa",
  ORANGE: "Orange",
  AIRTEL: "Airtel",
  CARD: "Visa / Mastercard",
  INTERNAL: "Solde Kwetu Shop",
};

/** Un total par devise et par sens : jamais de dollars additionnés à des francs. */
function totalsByCurrency(lines: { currency: string; cents: number; incoming: boolean }[]) {
  const totals = new Map<string, { in: number; out: number }>();
  for (const line of lines) {
    const row = totals.get(line.currency) ?? { in: 0, out: 0 };
    row[line.incoming ? "in" : "out"] += line.cents;
    totals.set(line.currency, row);
  }
  return [...totals.entries()].sort(([a], [b]) => a.localeCompare(b));
}

export async function buildPaymentsReport(input: {
  range: ExportRange;
  group: string;
  /** La recherche de l'écran : nom ou référence. */
  q?: string;
  tz: number;
}): Promise<ReportDoc> {
  const { range, group, tz } = input;
  const q = input.q?.trim() ?? "";
  const rows = await withDbRetry(() =>
    prisma.walletTransaction.findMany({
      where: {
        createdAt: range.created,
        ...(isOperationGroup(group) ? { type: { in: [...OPERATION_GROUPS[group]] } } : {}),
        ...(q
          ? {
              OR: [
                { reference: { contains: q, mode: "insensitive" as const } },
                { wallet: { user: { name: { contains: q, mode: "insensitive" as const } } } },
              ],
            }
          : {}),
      },
      orderBy: { createdAt: "desc" },
      take: ROW_LIMIT,
      select: {
        type: true,
        status: true,
        amountCents: true,
        currency: true,
        provider: true,
        reference: true,
        metadata: true,
        createdAt: true,
        wallet: { select: { user: { select: { name: true } } } },
      },
    }),
  );

  const confirmed = rows
    .filter((row) => row.status === "SUCCESS")
    .map((row) => ({
      currency: row.currency,
      cents: Math.abs(row.amountCents),
      incoming: !operationOutgoing(row),
    }));

  return {
    fileName: `paiements-${range.label}`,
    title: "Paiements",
    period: range.label,
    tz,
    generatedAt: new Date(),
    summary: [
      { label: "Opérations", value: rows.length, kind: "int" },
      ...totalsByCurrency(confirmed).flatMap(([currency, total]) => [
        { label: `Entré dans les portefeuilles (${currency})`, value: total.in, kind: "money" as const },
        { label: `Sorti des portefeuilles (${currency})`, value: total.out, kind: "money" as const },
      ]),
    ],
    sections: [
      {
        title: "Opérations",
        columns: [
          { label: "Date", kind: "date" },
          { label: "Opération", width: 32 },
          { label: "Personne" },
          { label: "Montant", kind: "money" },
          { label: "Devise", width: 8 },
          { label: "Moyen", width: 18 },
          { label: "État", width: 12 },
          { label: "Référence", width: 30 },
        ],
        rows: rows.map((row) => [
          row.createdAt,
          operationLabel(row),
          row.wallet.user.name,
          operationOutgoing(row) ? -Math.abs(row.amountCents) : Math.abs(row.amountCents),
          row.currency,
          PROVIDERS[row.provider] ?? row.provider,
          statusWord("wallet", row.status),
          row.reference ?? "",
        ]),
      },
    ],
    notes: [
      "Les montants sont vus du portefeuille de la personne : négatif quand l’argent en sort.",
      "Les totaux ne comptent que les opérations confirmées, devise par devise.",
      ...(rows.length === ROW_LIMIT
        ? [`Liste arrêtée aux ${ROW_LIMIT} opérations les plus récentes : choisissez une période plus courte.`]
        : []),
    ],
  };
}

export async function buildTransactionsReport(input: {
  label: string;
  type: TxType;
  state: TxState | "all";
  shopId: string | null;
  from: Date | null;
  to: Date | null;
  tz: number;
}): Promise<ReportDoc> {
  const { label, type, state, shopId, from, to, tz } = input;
  const rows: Awaited<ReturnType<typeof listTransactions>>["rows"] = [];
  let cursor = decodeCursor(null);
  // Même liste que l'écran, page après page.
  while (rows.length < ROW_LIMIT) {
    const page = await listTransactions({ type, state, shopId, from, to, cursor, limit: 500 });
    rows.push(...page.rows);
    cursor = decodeCursor(page.nextCursor);
    if (!cursor) break;
  }

  const stateWord: Record<TxState, string> = { pending: "En attente", done: "Terminée", failed: "Échouée ou annulée" };

  return {
    fileName: `transactions-${label}`,
    title: "Suivi des transactions",
    period: label,
    tz,
    generatedAt: new Date(),
    summary: [{ label: "Lignes", value: rows.length, kind: "int" }],
    sections: [
      {
        title: "Transactions",
        columns: [
          { label: "Date", kind: "date" },
          { label: "Opération", width: 34 },
          { label: "Personne" },
          { label: "Business" },
          { label: "Montant", kind: "money" },
          { label: "Devise", width: 8 },
          { label: "État", width: 22 },
          { label: "Situation", width: 18 },
          { label: "Motif", width: 30 },
          { label: "Commande", width: 12 },
        ],
        rows: rows.map((row): Cell[] => [
          row.at,
          row.title,
          row.who ?? "",
          row.shopName ?? "",
          row.amountCents,
          row.amountCents === null ? "" : row.currency,
          row.status,
          stateWord[row.state],
          row.reason ?? "",
          row.orderId?.slice(-8).toUpperCase() ?? "",
        ]),
      },
    ],
    notes:
      rows.length >= ROW_LIMIT
        ? [`Liste arrêtée à ${rows.length} lignes : choisissez une période plus courte ou un filtre.`]
        : [],
  };
}
