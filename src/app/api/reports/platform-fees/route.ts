import type { PlatformFeeKind, Prisma } from "@/generated/prisma/client";
import { assertChipShopOwner } from "@/lib/kyc";
import { getPlatformFeeSettings, publicFeeSettings } from "@/lib/platform-fees";
import {
  REVENUE_KINDS,
  REVENUE_SOURCES,
  aggregateRevenue,
  parseBucket,
} from "@/lib/platform-revenue";
import { prisma, withDbRetry } from "@/lib/prisma";
import { reportRange } from "@/lib/reports";
import { getSession } from "@/lib/session";
import { NextResponse } from "next/server";

const WITH_ORDER = {
  order: {
    select: {
      id: true,
      shop: { select: { name: true } },
      courier: { select: { name: true } },
    },
  },
} satisfies Prisma.PlatformFeeInclude;

export async function GET(req: Request) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }
  const { isOwner } = await assertChipShopOwner(session.user.id);
  if (!isOwner) {
    return NextResponse.json({ error: "Réservé au owner" }, { status: 403 });
  }

  const url = new URL(req.url);
  const { period, from, to, created, tz } = reportRange(url.searchParams);
  const bucket = parseBucket(url.searchParams.get("bucket"), period, from, to);
  const kind = url.searchParams.get("kind");
  const csv = url.searchParams.get("csv") === "1";

  const feeKind = kind && REVENUE_KINDS.includes(kind) ? (kind as PlatformFeeKind) : undefined;
  const where: Prisma.PlatformFeeWhereInput = {
    reversedAt: null,
    createdAt: created,
    ...(feeKind ? { kind: feeKind } : {}),
  };

  if (csv) {
    const all = await withDbRetry(() =>
      prisma.platformFee.findMany({ where, orderBy: { createdAt: "desc" }, include: WITH_ORDER }),
    );
    const header =
      "date,kind,amountCents,grossFeeCents,providerCostCents,netAmountCents,partnerShareCents,currency,amountUsdCents,orderId,shop,courier,note\n";
    const rows = all
      .map((f) =>
        [
          f.createdAt.toISOString(),
          f.kind,
          f.amountCents,
          f.grossFeeCents,
          f.providerCostCents,
          f.netAmountCents,
          f.partnerShareCents,
          f.currency,
          f.amountUsdCents,
          f.orderId ?? "",
          f.order?.shop.name ?? "",
          f.order?.courier?.name ?? "",
          `"${(f.note ?? "").replace(/"/g, '""')}"`,
        ].join(","),
      )
      .join("\n");
    return new NextResponse(header + rows, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": "attachment; filename=platform-fees.csv",
      },
    });
  }

  const [all, fees, settings, challenges] = await Promise.all([
    // Les totaux portent sur toute la période, sans plafond.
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
        take: 500,
        include: WITH_ORDER,
      }),
    ),
    getPlatformFeeSettings(),
    withDbRetry(() =>
      prisma.dailyChallenge.count({
        where: {
          createdAt: created,
          sponsorCampaignId: { not: null },
        },
      }),
    ).catch(() => 0),
  ]);

  const { total, bySource, series } = aggregateRevenue(all, {
    bucket,
    from,
    to,
    tz: period === "range" ? tz : undefined,
  });
  // Défis sponsorisés : comptés pour mémoire, leur argent passe par la publicité.
  bySource.challenges.count = challenges;
  const net = (source: (typeof REVENUE_SOURCES)[number]) => bySource[source].shipshopNetUsdCents;

  return NextResponse.json({
    bucket,
    period,
    settings: publicFeeSettings(settings),
    totals: {
      grossFeeUsdCents: total.grossUsdCents,
      cinetPayCostUsdCents: total.providerCostUsdCents,
      partnerShareUsdCents: total.partnerShareUsdCents,
      netUsdCents: total.shipshopNetUsdCents,
      inUsdCents: total.grossUsdCents,
      outUsdCents: total.providerCostUsdCents + total.partnerShareUsdCents,
    },
    summary: {
      saleUsdCents: net("sale"),
      shippingUsdCents: net("shipping"),
      withdrawalUsdCents: net("withdrawal"),
      depositUsdCents: net("deposit"),
      transferExternalUsdCents: net("transferExternal"),
      ticketUsdCents: net("ticket"),
      boostUsdCents: net("boost"),
      proUsdCents: net("pro"),
      giftUsdCents: net("gift"),
      adsUsdCents: net("ads"),
      totalUsdCents: total.shipshopNetUsdCents,
      saleCount: bySource.sale.count,
      shippingCount: bySource.shipping.count,
    },
    bySource: REVENUE_SOURCES.map((source) => bySource[source]),
    series,
    fees: fees.map((f) => ({
      id: f.id,
      kind: f.kind,
      amountCents: f.amountCents,
      grossFeeCents: f.grossFeeCents,
      providerCostCents: f.providerCostCents,
      netAmountCents: f.netAmountCents || f.amountCents,
      partnerShareCents: f.partnerShareCents,
      feeBpsSnapshot: f.feeBpsSnapshot,
      providerBpsSnapshot: f.providerBpsSnapshot,
      currency: f.currency,
      amountUsdCents: f.amountUsdCents,
      createdAt: f.createdAt,
      orderId: f.orderId,
      shopName: f.order?.shop.name ?? null,
      courierName: f.order?.courier?.name ?? null,
      note: f.note,
    })),
  });
}
