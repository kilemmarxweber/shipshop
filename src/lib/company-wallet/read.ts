/** Portefeuille d'un partenaire : soldes, mouvements et résultats des livreurs. */
import type { Prisma } from "@/generated/prisma/client";
import { courierGain, shippingFeeRate } from "@/lib/delivery/history";
import { type AppCurrency, parseCurrency } from "@/lib/money";
import { deliveryActivity, statsByCourier } from "@/lib/people/queries";
import { getPlatformFeeSettings, MIN_CASH_MOVE_CENTS } from "@/lib/platform-fees";
import { prisma, withDbRetry } from "@/lib/prisma";

const ENTRIES_PAGE = 20;

export type MoneyByCurrency = { currency: AppCurrency; cents: number }[];

function moneyList(map: Map<AppCurrency, number>): MoneyByCurrency {
  return [...map]
    .filter(([, cents]) => cents !== 0)
    .map(([currency, cents]) => ({ currency, cents }))
    .sort((a, b) => b.cents - a.cents);
}

function add(map: Map<AppCurrency, number>, currency: string | null, cents: number) {
  const code = parseCurrency(currency);
  map.set(code, (map.get(code) ?? 0) + cents);
}

/** Courses attribuées dont l'argent n'est pas encore versé à la société. */
async function pendingGains(companyId: string) {
  const [orders, feeRate] = await Promise.all([
    withDbRetry(() =>
      prisma.order.findMany({
        where: {
          courier: { companyId },
          fulfillmentType: "DELIVERY",
          status: { in: ["ASSIGNED", "FULFILLING", "OUT_FOR_DELIVERY", "AWAITING_CONFIRM"] },
          shippingCents: { gt: 0 },
          platformFees: { none: { kind: "SHIPPING", reversedAt: null } },
        },
        select: {
          shippingCents: true,
          shippingFeeCents: true,
          createdAt: true,
          paidAt: true,
          product: { select: { currency: true } },
          supportRefund: { select: { shippingRefundCents: true } },
        },
        take: 1000,
      }),
    ),
    shippingFeeRate(),
  ]);
  const sums = new Map<AppCurrency, number>();
  for (const order of orders) {
    const gain = courierGain(order, feeRate);
    add(sums, gain.currency, gain.gainCents);
  }
  return moneyList(sums);
}

export async function companyWallet(companyId: string) {
  const [sums, pending, settings] = await Promise.all([
    withDbRetry(() =>
      prisma.courierCompanyEntry.groupBy({
        by: ["currency"],
        where: { companyId },
        _sum: { amountCents: true },
      }),
    ),
    pendingGains(companyId),
    getPlatformFeeSettings(),
  ]);
  const balances = new Map<AppCurrency, number>();
  for (const row of sums) add(balances, row.currency, row._sum.amountCents ?? 0);
  return {
    balances: moneyList(balances),
    pending,
    withdrawFeeBps: settings.withdrawFeeBps,
    minWithdrawCents: MIN_CASH_MOVE_CENTS,
  };
}

/** Mouvements du portefeuille, du plus récent au plus ancien. */
export async function companyEntries(companyId: string, page: number) {
  // Reprise sans solde disponible (0) : sans effet pour la société.
  const where: Prisma.CourierCompanyEntryWhereInput = { companyId, amountCents: { not: 0 } };
  const [rows, total] = await Promise.all([
    withDbRetry(() =>
      prisma.courierCompanyEntry.findMany({
        where,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: (page - 1) * ENTRIES_PAGE,
        take: ENTRIES_PAGE,
        select: {
          id: true,
          kind: true,
          amountCents: true,
          currency: true,
          createdAt: true,
          orderId: true,
          courier: { select: { name: true } },
          order: { select: { deliveryCommune: true, shop: { select: { name: true } } } },
          withdrawal: {
            select: { status: true, provider: true, phone: true, feeCents: true, netCents: true },
          },
        },
      }),
    ),
    withDbRetry(() => prisma.courierCompanyEntry.count({ where })),
  ]);
  return {
    items: rows.map((row) => ({
      id: row.id,
      kind: row.kind,
      amountCents: row.amountCents,
      currency: parseCurrency(row.currency),
      createdAt: row.createdAt,
      orderRef: row.orderId?.slice(0, 8) ?? null,
      courier: row.courier?.name ?? null,
      shop: row.order?.shop.name ?? null,
      commune: row.order?.deliveryCommune ?? null,
      withdrawal: row.withdrawal,
    })),
    page,
    total,
    hasMore: page * ENTRIES_PAGE < total,
  };
}

/** Gains et résultats des livreurs sur une période (`to` exclu). */
export async function companyPerformance(
  companyId: string,
  period: { from: Date | null; to: Date | null },
) {
  const range = {
    ...(period.from ? { gte: period.from } : {}),
    ...(period.to ? { lt: period.to } : {}),
  };
  const limited = Boolean(period.from || period.to);
  // Course remise : date de remise ; sinon (en cours, échouée) : date de commande.
  const inPeriod: Prisma.OrderWhereInput = limited
    ? { OR: [{ deliveredAt: range }, { deliveredAt: null, createdAt: range }] }
    : {};
  const [couriers, gains, activity] = await Promise.all([
    withDbRetry(() =>
      prisma.courier.findMany({
        where: { companyId },
        select: {
          id: true,
          name: true,
          archivedAt: true,
          isAvailable: true,
          user: { select: { image: true } },
        },
        orderBy: { name: "asc" },
        take: 300,
      }),
    ),
    withDbRetry(() =>
      prisma.courierCompanyEntry.groupBy({
        by: ["courierId", "currency"],
        where: {
          companyId,
          kind: { in: ["DELIVERY", "DELIVERY_REVERSAL"] },
          ...(limited ? { createdAt: range } : {}),
        },
        _sum: { amountCents: true },
      }),
    ),
    deliveryActivity({ courier: { companyId }, ...inPeriod }),
  ]);
  const stats = await statsByCourier(
    couriers.map((courier) => courier.id),
    inPeriod,
  );
  const total = new Map<AppCurrency, number>();
  const byCourier = new Map<string, Map<AppCurrency, number>>();
  for (const row of gains) {
    const cents = row._sum.amountCents ?? 0;
    add(total, row.currency, cents);
    if (!row.courierId) continue;
    const own = byCourier.get(row.courierId) ?? new Map<AppCurrency, number>();
    add(own, row.currency, cents);
    byCourier.set(row.courierId, own);
  }
  const rows = couriers.map((courier) => {
    const own = stats.get(courier.id);
    return {
      id: courier.id,
      name: courier.name,
      image: courier.user?.image ?? null,
      available: courier.isAvailable && !courier.archivedAt,
      suspended: Boolean(courier.archivedAt),
      delivered: own?.completed ?? 0,
      ongoing: own?.ongoing ?? 0,
      failed: own?.failed ?? 0,
      successRate: own?.successRate ?? null,
      gains: moneyList(byCourier.get(courier.id) ?? new Map()),
    };
  });
  rows.sort((a, b) => b.delivered - a.delivered || b.ongoing - a.ongoing || a.name.localeCompare(b.name, "fr"));
  return { gains: moneyList(total), activity, couriers: rows };
}
