/** Bénéfices plateforme : mêmes lignes et mêmes calculs que l'écran. */
import type { PlatformFeeKind, Prisma } from "@/generated/prisma/client";
import {
  REVENUE_KINDS,
  REVENUE_SOURCES,
  REVENUE_SOURCE_LABELS,
  aggregateRevenue,
  feeUsd,
  sourceFromKind,
} from "@/lib/platform-revenue";
import { prisma, withDbRetry } from "@/lib/prisma";
import type { ReportDoc } from "./doc";
import type { ExportRange } from "./range";

const ROW_LIMIT = 20_000;

export async function buildPlatformReport(input: {
  range: ExportRange;
  kind: string | null;
  tz: number;
}): Promise<ReportDoc> {
  const { range, kind, tz } = input;
  const feeKind = kind && REVENUE_KINDS.includes(kind) ? (kind as PlatformFeeKind) : undefined;
  const where: Prisma.PlatformFeeWhereInput = {
    reversedAt: null,
    createdAt: range.created,
    ...(feeKind ? { kind: feeKind } : {}),
  };

  // Les totaux portent sur toute la période ; le détail est plafonné.
  const [all, detail] = await Promise.all([
    withDbRetry(() =>
      prisma.platformFee.findMany({
        where,
        select: {
          kind: true,
          amountCents: true,
          amountUsdCents: true,
          grossFeeCents: true,
          providerCostCents: true,
          netAmountCents: true,
          partnerShareCents: true,
          createdAt: true,
        },
      }),
    ),
    withDbRetry(() =>
      prisma.platformFee.findMany({
        where,
        orderBy: { createdAt: "desc" },
        take: ROW_LIMIT,
        include: {
          order: {
            select: { id: true, shop: { select: { name: true } }, courier: { select: { name: true } } },
          },
        },
      }),
    ),
  ]);

  const { total, bySource } = aggregateRevenue(all, { bucket: "month", from: range.from });
  const sources = REVENUE_SOURCES.map((source) => bySource[source]).filter((row) => row.count > 0);

  return {
    fileName: `benefices-plateforme-${range.label}`,
    title: "Bénéfices plateforme",
    period: range.label,
    tz,
    generatedAt: new Date(),
    summary: [
      { label: "Net Kuetu Shop (USD)", value: total.shipshopNetUsdCents, kind: "money" },
      { label: "Brut des frais (USD)", value: total.grossUsdCents, kind: "money" },
      { label: "Coût CinetPay (USD)", value: total.providerCostUsdCents, kind: "money" },
      { label: "Parts partenaires (USD)", value: total.partnerShareUsdCents, kind: "money" },
      { label: "Nombre d’encaissements", value: total.count, kind: "int" },
    ],
    sections: [
      {
        title: "Par source",
        columns: [
          { label: "Source", width: 30 },
          { label: "Nombre", kind: "int" },
          { label: "Brut (USD)", kind: "money" },
          { label: "CinetPay (USD)", kind: "money" },
          { label: "Partenaires (USD)", kind: "money" },
          { label: "Net (USD)", kind: "money" },
        ],
        rows: sources.map((row) => [
          REVENUE_SOURCE_LABELS[row.source],
          row.count,
          row.grossUsdCents,
          row.providerCostUsdCents,
          row.partnerShareUsdCents,
          row.shipshopNetUsdCents,
        ]),
      },
      {
        title: "Détail",
        columns: [
          { label: "Date", kind: "date" },
          { label: "Source", width: 26 },
          { label: "Business" },
          { label: "Livreur" },
          { label: "Commande", width: 12 },
          { label: "Montant d’origine", kind: "money" },
          { label: "Devise", width: 8 },
          { label: "Brut (USD)", kind: "money" },
          { label: "CinetPay (USD)", kind: "money" },
          { label: "Partenaires (USD)", kind: "money" },
          { label: "Net (USD)", kind: "money" },
          { label: "Note", width: 40 },
        ],
        rows: detail.map((fee) => {
          const usd = feeUsd(fee);
          return [
            fee.createdAt,
            REVENUE_SOURCE_LABELS[sourceFromKind(fee.kind)],
            fee.order?.shop.name ?? "",
            fee.order?.courier?.name ?? "",
            fee.order?.id.slice(-8).toUpperCase() ?? "",
            fee.amountCents,
            fee.currency,
            usd.gross,
            usd.provider,
            usd.partner,
            usd.net,
            fee.note ?? "",
          ];
        }),
      },
    ],
    notes:
      detail.length === ROW_LIMIT
        ? [`Le détail s’arrête aux ${ROW_LIMIT} lignes les plus récentes ; les totaux couvrent toute la période.`]
        : [],
  };
}
