/**
 * Rapport d'une boutique : ventes reçues, en cours et annulées, puis le stock
 * (entrées, sorties, reste). Montants en dollars, comme à l'écran.
 */
import { orderStatusWord } from "@/lib/admin-transactions/words";
import { shopFxRates, toUsdCents } from "@/lib/money";
import { prisma, withDbRetry } from "@/lib/prisma";
import { CLOSED_BAD, COMPLETED, productRevenue, sellerNetCents, toUsdOrder, type OrderRow } from "@/lib/reports";
import type { Cell, ReportDoc } from "./doc";
import type { ExportRange } from "./range";

const ROW_LIMIT = 20_000;

export type Situation = "received" | "pending" | "closed";

export function situationOf(status: string): Situation {
  if ((COMPLETED as string[]).includes(status)) return "received";
  if ((CLOSED_BAD as string[]).includes(status)) return "closed";
  return "pending";
}

const SITUATION_WORD: Record<Situation, string> = {
  received: "Reçue",
  pending: "En cours",
  closed: "Annulée ou remboursée",
};

type StockRow = {
  title: string;
  shopName: string;
  entries: number;
  removals: number;
  soldReceived: number;
  soldPending: number;
  stock: number;
  priceCents: number;
};

export async function buildSellerReport(input: {
  shops: { id: string; name: string }[];
  range: ExportRange;
  tz: number;
}): Promise<ReportDoc> {
  const { shops, range, tz } = input;
  const shopIds = shops.map((shop) => shop.id);
  const many = shops.length > 1;
  const shopNames = new Map(shops.map((shop) => [shop.id, shop.name]));

  const [orderRows, movements, products, firstEntry] = await Promise.all([
    withDbRetry(() =>
      prisma.order.findMany({
        where: { shopId: { in: shopIds }, createdAt: range.created },
        orderBy: { createdAt: "desc" },
        take: ROW_LIMIT,
        select: {
          id: true,
          status: true,
          createdAt: true,
          quantity: true,
          purchaseType: true,
          productId: true,
          shopId: true,
          optionColor: true,
          optionSize: true,
          productCents: true,
          shippingCents: true,
          protectionFeeCents: true,
          saleFeeCents: true,
          creatorFeeCents: true,
          totalCents: true,
          amountCents: true,
          product: { select: { title: true, currency: true, priceCents: true } },
          shop: { select: { fxCdfPerUsd: true, fxKwPerUsd: true } },
          buyer: { select: { name: true } },
        },
      }),
    ),
    // Stock libre seulement : le stock réservé aux précommandes est à part.
    // Les ventes par lot et leurs retours se lisent dans les commandes, comme
    // les autres ; une quantité nulle ne change pas le stock (stock rangé dans un lot).
    withDbRetry(() =>
      prisma.stockMovement.findMany({
        where: {
          shopId: { in: shopIds },
          pool: "FREE",
          createdAt: range.created,
          kind: { notIn: ["LOT_SALE", "LOT_RETURN"] },
          quantity: { not: 0 },
        },
        orderBy: { createdAt: "desc" },
        take: ROW_LIMIT,
        select: {
          createdAt: true,
          quantity: true,
          note: true,
          productId: true,
          product: { select: { title: true } },
        },
      }),
    ),
    withDbRetry(() =>
      prisma.product.findMany({
        where: { shopId: { in: shopIds } },
        orderBy: { title: "asc" },
        select: {
          id: true,
          title: true,
          shopId: true,
          quantity: true,
          priceCents: true,
          currency: true,
          status: true,
          shop: { select: { fxCdfPerUsd: true, fxKwPerUsd: true } },
        },
      }),
    ),
    withDbRetry(() =>
      prisma.stockMovement.findFirst({
        where: { shopId: { in: shopIds }, pool: "FREE", kind: { in: ["ADJUSTMENT", "LOT_RECEIPT", "LOT_ADJUSTMENT"] } },
        orderBy: { createdAt: "asc" },
        select: { createdAt: true },
      }),
    ),
  ]);

  const orders = orderRows.map(toUsdOrder);
  // La colonne des promoteurs n'apparaît que si l'un d'eux a été payé.
  const promoted = orders.some((order) => situationOf(order.status) !== "closed" && order.creatorFeeCents > 0);

  const stock = new Map<string, StockRow>(
    products.map((product) => [
      product.id,
      {
        title: product.title,
        shopName: shopNames.get(product.shopId) ?? "",
        entries: 0,
        removals: 0,
        soldReceived: 0,
        soldPending: 0,
        stock: Math.max(0, product.quantity),
        priceCents: toUsdCents(product.priceCents, product.currency, shopFxRates(product.shop)),
      },
    ]),
  );

  const moves: { at: Date; title: string; type: string; quantity: number; detail: string }[] = [];
  for (const move of movements) {
    const row = stock.get(move.productId);
    if (row) {
      if (move.quantity > 0) row.entries += move.quantity;
      else row.removals -= move.quantity;
    }
    moves.push({
      at: move.createdAt,
      title: move.product.title,
      type: move.quantity > 0 ? "Entrée" : "Retrait",
      quantity: move.quantity,
      detail: move.note ?? "",
    });
  }

  const totals = {
    received: { count: 0, cents: 0 },
    pending: { count: 0, cents: 0 },
    closed: { count: 0, cents: 0 },
    feeCents: 0,
    creatorCents: 0,
    netCents: 0,
  };

  const salesRows: Cell[][] = orders.map((order) => {
    const situation = situationOf(order.status);
    const amount = productRevenue(order as unknown as OrderRow);
    const fee = situation === "closed" ? 0 : order.saleFeeCents || 0;
    const creator = situation === "closed" ? 0 : order.creatorFeeCents || 0;
    const net = situation === "closed" ? 0 : sellerNetCents(order);
    totals[situation].count += 1;
    totals[situation].cents += amount;
    if (situation === "received") {
      totals.feeCents += fee;
      totals.creatorCents += creator;
      totals.netCents += net;
    }

    // Une précommande sort du stock réservé, pas du stock de la boutique.
    if (order.purchaseType === "REAL_STOCK" && situation !== "closed") {
      const row = stock.get(order.productId);
      if (row) {
        if (situation === "received") row.soldReceived += order.quantity;
        else row.soldPending += order.quantity;
      }
      moves.push({
        at: order.createdAt,
        title: order.product.title,
        type: situation === "received" ? "Sortie (vente reçue)" : "Sortie (vente en cours)",
        quantity: -order.quantity,
        detail: `Commande ${order.id.slice(-8).toUpperCase()}`,
      });
    }

    return [
      order.createdAt,
      order.id.slice(-8).toUpperCase(),
      order.product.title,
      [order.optionColor, order.optionSize].filter(Boolean).join(" · "),
      order.quantity,
      order.buyer.name,
      ...(many ? [shopNames.get(order.shopId) ?? ""] : []),
      SITUATION_WORD[situation],
      orderStatusWord(order),
      amount,
      fee,
      ...(promoted ? [creator] : []),
      net,
    ];
  });

  const stockRows = [...stock.values()].filter(
    (row) => row.stock > 0 || row.entries || row.removals || row.soldReceived || row.soldPending,
  );
  const sum = (pick: (row: StockRow) => number) => stockRows.reduce((total, row) => total + pick(row), 0);
  moves.sort((a, b) => b.at.getTime() - a.at.getTime());

  const notes = [
    "Montants en dollars US, au taux de chaque Business.",
    "Sorties : unités des ventes reçues ou en cours. Une commande annulée ou remboursée n’y compte pas.",
    firstEntry
      ? `Les ajouts et corrections de stock sont enregistrés depuis le ${firstEntry.createdAt.toLocaleDateString("fr-FR")} : les plus anciens n’apparaissent pas.`
      : "Aucun ajout de stock n’est encore enregistré : ils le sont à partir de maintenant, à chaque ajout ou correction d’article.",
  ];
  if (orderRows.length === ROW_LIMIT) {
    notes.push(`Seules les ${ROW_LIMIT} commandes les plus récentes sont reprises : choisissez une période plus courte.`);
  }

  const name = shops.length === 1 ? shops[0]!.name : "mes Business";

  return {
    fileName: `rapport-${name}-${range.label}`,
    title: shops.length === 1 ? `Rapport de ${name}` : `Rapport de ${shops.length} boutiques`,
    period: range.label,
    tz,
    generatedAt: new Date(),
    summary: [
      { label: "Ventes reçues", value: totals.received.count, kind: "int" },
      { label: "Montant reçu (USD)", value: totals.received.cents, kind: "money" },
      { label: "Ventes en cours", value: totals.pending.count, kind: "int" },
      { label: "Montant en cours (USD)", value: totals.pending.cents, kind: "money" },
      { label: "Annulées ou remboursées", value: totals.closed.count, kind: "int" },
      { label: "Montant annulé (USD)", value: totals.closed.cents, kind: "money" },
      { label: "Frais Kuetu Shop (USD)", value: totals.feeCents, kind: "money" },
      ...(promoted
        ? [{ label: "Part des promoteurs (USD)", value: totals.creatorCents, kind: "money" as const }]
        : []),
      { label: "Net sur ventes reçues (USD)", value: totals.netCents, kind: "money" },
      { label: "Unités entrées", value: sum((row) => row.entries), kind: "int" },
      { label: "Unités sorties", value: sum((row) => row.soldReceived + row.soldPending), kind: "int" },
      { label: "Stock aujourd’hui (unités)", value: sum((row) => row.stock), kind: "int" },
      { label: "Valeur du stock (USD)", value: sum((row) => row.stock * row.priceCents), kind: "money" },
    ],
    sections: [
      {
        title: "Ventes",
        note: "Pour une vente en cours, les frais et le net sont prévisionnels.",
        columns: [
          { label: "Date", kind: "date" },
          { label: "Commande", width: 12 },
          { label: "Article", width: 32 },
          { label: "Option", width: 14 },
          { label: "Qté", kind: "int", width: 7 },
          { label: "Client" },
          ...(many ? [{ label: "Business" }] : []),
          { label: "Situation" },
          { label: "État" },
          { label: "Montant (USD)", kind: "money" },
          { label: "Frais (USD)", kind: "money" },
          ...(promoted ? [{ label: "Promoteurs (USD)", kind: "money" as const }] : []),
          { label: "Net (USD)", kind: "money" },
        ],
        rows: salesRows,
      },
      {
        title: "Stock par article",
        columns: [
          { label: "Article", width: 32 },
          ...(many ? [{ label: "Business" }] : []),
          { label: "Entrées", kind: "int" },
          { label: "Retraits", kind: "int" },
          { label: "Sorties reçues", kind: "int" },
          { label: "Sorties en cours", kind: "int" },
          { label: "Stock aujourd’hui", kind: "int" },
          { label: "Prix (USD)", kind: "money" },
          { label: "Valeur (USD)", kind: "money" },
        ],
        rows: stockRows.map((row) => [
          row.title,
          ...(many ? [row.shopName] : []),
          row.entries,
          row.removals,
          row.soldReceived,
          row.soldPending,
          row.stock,
          row.priceCents,
          row.stock * row.priceCents,
        ]),
      },
      {
        title: "Entrées et sorties",
        columns: [
          { label: "Date", kind: "date" },
          { label: "Article", width: 32 },
          { label: "Mouvement" },
          { label: "Quantité", kind: "int" },
          { label: "Détail", width: 36 },
        ],
        rows: moves.map((move) => [move.at, move.title, move.type, move.quantity, move.detail]),
      },
    ],
    notes,
  };
}
