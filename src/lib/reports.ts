import type { OrderStatus, Prisma } from "@/generated/prisma/client";
import { DAILY_MAX_DAYS } from "@/lib/day-filter";
import { assertChipShopOwner } from "@/lib/kyc";
import { shopFxRates, toUsdCents, WALLET_BALANCE_SELECT, walletUsdCents } from "@/lib/money";
import { DAY_HOURS, hourKey, hourOf, seriesKey } from "@/lib/platform-revenue";
import { prisma, withDbRetry } from "@/lib/prisma";
import { customRange } from "@/lib/report-custom-range";
import { mediaCoverUrl } from "@/lib/media";

type RollingPeriod = "7d" | "30d" | "90d" | "all";
/**
 * « day » : un seul jour choisi (aujourd'hui, hier ou une date précise).
 * « range » : du premier au dernier jour choisis.
 */
export type ReportPeriod = RollingPeriod | "day" | "range";

export const COMPLETED: OrderStatus[] = ["DELIVERED", "PICKED_UP"];
export const IN_PROGRESS: OrderStatus[] = [
  "PAID",
  "ASSIGNED",
  "FULFILLING",
  "OUT_FOR_DELIVERY",
  "READY_FOR_PICKUP",
  "AWAITING_CONFIRM",
  "FAILED",
];
export const CLOSED_BAD: OrderStatus[] = ["CANCELLED", "REFUNDED"];

export function parsePeriod(raw: string | null): RollingPeriod {
  if (raw === "7d" || raw === "30d" || raw === "90d" || raw === "all") {
    return raw;
  }
  return "30d";
}

export function periodStart(period: RollingPeriod): Date | null {
  if (period === "all") return null;
  const days = period === "7d" ? 7 : period === "90d" ? 90 : 30;
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - (days - 1));
  return d;
}

export function periodLabel(period: RollingPeriod) {
  return (
    {
      "7d": "7 jours",
      "30d": "30 jours",
      "90d": "90 jours",
      all: "Tout",
    } as const
  )[period];
}

/** Entre deux instants, `to` exclu. Undefined : pas de limite. */
function between(from: Date | null, to: Date | null): Prisma.DateTimeFilter | undefined {
  if (!from && !to) return undefined;
  return { ...(from ? { gte: from } : {}), ...(to ? { lt: to } : {}) };
}

/** Décalage de Kinshasa, si l'appareil n'envoie pas le sien. */
const DEFAULT_TZ = -60;

/** Heure (0–23) et jour (0 = dimanche) d'un instant, chez l'utilisateur. */
export function localHour(date: Date, tz: number = DEFAULT_TZ) {
  return new Date(date.getTime() - tz * 60_000).getUTCHours();
}

export function localWeekday(date: Date, tz: number = DEFAULT_TZ) {
  return new Date(date.getTime() - tz * 60_000).getUTCDay();
}

/**
 * Période demandée par un rapport : `period=7d|30d|90d|all`, une période libre
 * (`period=range&from=…&to=…`, voir customRange), ou un seul jour
 * avec `period=day&day=2026-12-29&tz=-60` (`tz` : getTimezoneOffset de
 * l'appareil, pour que le jour commence à minuit chez l'utilisateur et non chez
 * le serveur). `tz` sert aussi aux heures et jours d'achat de toutes les
 * périodes. Une date illisible donne les 30 jours habituels : la réponse
 * renvoie `period`, que l'écran compare à sa demande.
 */
export function reportRange(params: URLSearchParams) {
  const raw = params.get("tz");
  const tz = raw && Number.isInteger(Number(raw)) && Math.abs(Number(raw)) <= 840 ? Number(raw) : DEFAULT_TZ;
  const day = params.get("day") ?? "";
  const midnight = /^\d{4}-\d{2}-\d{2}$/.test(day) ? new Date(`${day}T00:00:00Z`) : null;
  if (
    params.get("period") === "day" &&
    midnight &&
    !Number.isNaN(midnight.getTime()) &&
    midnight.toISOString().startsWith(day)
  ) {
    const from = new Date(midnight.getTime() + tz * 60_000);
    const to = new Date(from.getTime() + DAY_HOURS.length * 3_600_000);
    return {
      period: "day" as ReportPeriod,
      label: midnight.toLocaleDateString("fr-FR", {
        timeZone: "UTC",
        day: "numeric",
        month: "long",
        year: "numeric",
      }),
      from: from as Date | null,
      to: to as Date | null,
      created: between(from, to),
      tz,
    };
  }
  const custom = customRange(params);
  if (custom) {
    return {
      period: "range" as ReportPeriod,
      label: custom.label,
      from: custom.from as Date | null,
      to: custom.to as Date | null,
      created: between(custom.from, custom.to),
      tz,
    };
  }
  const period = parsePeriod(params.get("period"));
  const from = periodStart(period);
  return {
    period: period as ReportPeriod,
    label: periodLabel(period) as string,
    from,
    to: null as Date | null,
    created: between(from, null),
    tz,
  };
}

/** Boutiques visibles selon le rôle. */
export async function resolveReportScope(userId: string) {
  const { org, isOwner } = await assertChipShopOwner(userId);

  if (isOwner) {
    // Toute la plateforme, quelle que soit l'organisation de la boutique.
    const shops = await withDbRetry(() =>
      prisma.shop.findMany({
        where: { isActive: true },
        select: {
          id: true,
          name: true,
          slug: true,
          ownerUserId: true,
          logoUrl: true,
          proUntil: true,
        },
        orderBy: { name: "asc" },
      }),
    );
    return { isOwner: true as const, orgId: org.id, shops };
  }

  // Vendeur : uniquement ses boutiques (pas toutes via membership org).
  const shops = await withDbRetry(() =>
    prisma.shop.findMany({
      where: {
        ownerUserId: userId,
        isActive: true,
      },
      select: {
        id: true,
        name: true,
        slug: true,
        ownerUserId: true,
        logoUrl: true,
        proUntil: true,
      },
      orderBy: { name: "asc" },
    }),
  );

  return { isOwner: false as const, orgId: org.id, shops };
}

export function orderDateFilter(
  from: Date | null,
): Prisma.OrderWhereInput | undefined {
  if (!from) return undefined;
  return { createdAt: { gte: from } };
}

export type OrderRow = {
  id: string;
  status: OrderStatus;
  productCents: number;
  shippingCents: number;
  protectionFeeCents: number;
  saleFeeCents: number;
  /** Part du promoteur, prise sur le vendeur. */
  creatorFeeCents: number;
  totalCents: number;
  amountCents: number;
  createdAt: Date;
  shopId: string;
  productId: string;
  product: { title: string; priceCents: number; quantity: number; images: string[] };
  shop: { id: string; name: string; ownerUserId: string | null };
  buyer: { id: string; name: string };
};

export function productRevenue(o: OrderRow) {
  return o.productCents || o.amountCents || 0;
}

/**
 * Ce que le vendeur reçoit d'une vente : le prix, moins la commission
 * Kuetu Shop et la part du promoteur. Comme au paiement (vendorNetCents).
 */
export function sellerNetCents(
  o: Pick<OrderRow, "productCents" | "amountCents" | "saleFeeCents" | "creatorFeeCents">,
) {
  const price = o.productCents || o.amountCents || 0;
  return Math.max(0, price - (o.saleFeeCents || 0) - (o.creatorFeeCents || 0));
}

/**
 * Situation des ventes par date : remises, en cours, annulées ou remboursées.
 * Par heure pour un seul jour, par jour, ou par mois pour « Tout » (avant :
 * « Tout » s'arrêtait 120 jours après la première vente et perdait les plus
 * récentes) et pour une longue période libre. `end` : fin (exclue) et décalage
 * de l'appareil d'une période libre.
 */
export function buildSeries(
  orders: OrderRow[],
  from: Date | null,
  period: ReportPeriod,
  end?: { to: Date | null; tz: number },
) {
  const to = period === "range" ? (end?.to ?? null) : null;
  const monthly =
    period === "all" ||
    Boolean(from && to && Math.round((to.getTime() - from.getTime()) / 86_400_000) > DAILY_MAX_DAYS);
  const dayStart = period === "day" ? from : null;
  // Période libre : les jours de l'utilisateur, quel que soit le fuseau du serveur.
  const clock = (date: Date) =>
    period === "range" && end
      ? new Date(date.getTime() + (date.getTimezoneOffset() - end.tz) * 60_000)
      : date;
  // Date locale, comme les libellés et le début de période.
  const keyOf = (date: Date) =>
    dayStart ? hourKey(date, dayStart) : seriesKey(clock(date), monthly ? "month" : "day");

  const start = clock(
    new Date(from ?? (orders.length ? Math.min(...orders.map((o) => o.createdAt.getTime())) : Date.now())),
  );
  start.setHours(0, 0, 0, 0);
  if (monthly) start.setDate(1);

  const map = new Map<
    string,
    { label: string; revenueCents: number; orders: number; pendingCents: number; lostCents: number }
  >();
  const addPoint = (key: string, label: string) =>
    map.set(key, { label, revenueCents: 0, orders: 0, pendingCents: 0, lostCents: 0 });
  if (dayStart) {
    for (const hour of DAY_HOURS) addPoint(hour.key, hour.label);
  } else {
    // Le graphique s'arrête à la fin de la période, jamais après maintenant.
    const now = new Date();
    const last = keyOf(to && to < now ? new Date(to.getTime() - 1) : now);
    const cursor = new Date(start);
    // `cursor` est déjà dans le calendrier affiché : pas de second décalage.
    const cursorKey = () => seriesKey(cursor, monthly ? "month" : "day");
    for (let n = 0; n < 400 && cursorKey() <= last; n += 1) {
      addPoint(
        cursorKey(),
        cursor.toLocaleDateString(
          "fr-FR",
          monthly ? { month: "short", year: "2-digit" } : { day: "2-digit", month: "short" },
        ),
      );
      if (monthly) cursor.setMonth(cursor.getMonth() + 1);
      else cursor.setDate(cursor.getDate() + 1);
    }
  }

  for (const o of orders) {
    const row = map.get(keyOf(o.createdAt));
    if (!row) continue;
    if (COMPLETED.includes(o.status)) {
      row.revenueCents += productRevenue(o);
      row.orders += 1;
    } else if (CLOSED_BAD.includes(o.status)) {
      row.lostCents += productRevenue(o);
    } else {
      row.pendingCents += productRevenue(o);
    }
  }

  return [...map.entries()].map(([date, v]) => ({ date, ...v }));
}

/** `tz` : décalage de l'appareil (getTimezoneOffset), pas celui du serveur. */
export function buildWeekdayHeat(orders: OrderRow[], tz: number = DEFAULT_TZ) {
  const buckets = Array.from({ length: 7 }, (_, i) => ({
    day: ["Dim", "Lun", "Mar", "Mer", "Jeu", "Ven", "Sam"][i]!,
    index: i,
    revenueCents: 0,
    orders: 0,
  }));
  for (const o of orders.filter((x) => COMPLETED.includes(x.status))) {
    const i = localWeekday(o.createdAt, tz);
    buckets[i]!.revenueCents += productRevenue(o);
    buckets[i]!.orders += 1;
  }
  // Décaler pour commencer lundi
  return [...buckets.slice(1), buckets[0]!].map(({ day, revenueCents, orders }) => ({
    day,
    revenueCents,
    orders,
  }));
}

/**
 * Les 24 heures, toujours de 0 h à 23 h. `dayStart` : minuit du jour choisi
 * chez l'utilisateur ; sinon l'heure de l'appareil (`tz`), pas celle du serveur.
 */
export function buildHourHeat(
  orders: OrderRow[],
  dayStart: Date | null = null,
  tz: number = DEFAULT_TZ,
) {
  const buckets = Array.from({ length: 24 }, (_, hour) => ({
    hour,
    label: `${String(hour).padStart(2, "0")}h`,
    revenueCents: 0,
    orders: 0,
  }));
  for (const o of orders.filter((x) => COMPLETED.includes(x.status))) {
    const bucket = buckets[dayStart ? hourOf(o.createdAt, dayStart) : localHour(o.createdAt, tz)];
    if (!bucket) continue;
    bucket.revenueCents += productRevenue(o);
    bucket.orders += 1;
  }
  return buckets;
}

export function summarizeOrders(orders: OrderRow[]) {
  let soldCents = 0;
  let shippingCents = 0;
  let protectionCents = 0;
  let saleFees = 0;
  let creatorFees = 0;
  let vendorGain = 0;
  let refundedCents = 0;
  let cancelledCents = 0;
  let inProgressCents = 0;
  let soldCount = 0;
  let refundedCount = 0;
  let cancelledCount = 0;
  let inProgressCount = 0;

  for (const o of orders) {
    const amount = productRevenue(o);
    if (COMPLETED.includes(o.status)) {
      soldCents += amount;
      shippingCents += o.shippingCents;
      protectionCents += o.protectionFeeCents;
      saleFees += o.saleFeeCents || 0;
      creatorFees += o.creatorFeeCents || 0;
      vendorGain += sellerNetCents(o);
      soldCount += 1;
    } else if (o.status === "REFUNDED") {
      refundedCents += amount;
      refundedCount += 1;
    } else if (o.status === "CANCELLED") {
      cancelledCents += amount;
      cancelledCount += 1;
    } else {
      inProgressCents += amount;
      inProgressCount += 1;
    }
  }

  return {
    soldCents,
    gmvCents: soldCents,
    aovCents: soldCount > 0 ? Math.round(soldCents / soldCount) : 0,
    takeRateBps: soldCents > 0 ? Math.round((saleFees * 10_000) / soldCents) : 0,
    vendorGainCents: vendorGain,
    platformFeeCents: saleFees,
    creatorFeeCents: creatorFees,
    shippingCents,
    refundedCents,
    cancelledCents,
    inProgressCents,
    soldCount,
    refundedCount,
    cancelledCount,
    inProgressCount,
    orderCount: orders.length,
  };
}

export async function loadOrdersForShops(
  shopIds: string[],
  created: Prisma.DateTimeFilter | undefined,
): Promise<OrderRow[]> {
  if (shopIds.length === 0) return [];
  const rows = await withDbRetry(() =>
    prisma.order.findMany({
      where: {
        shopId: { in: shopIds },
        createdAt: created,
      },
      select: {
        id: true,
        status: true,
        productCents: true,
        shippingCents: true,
        protectionFeeCents: true,
        saleFeeCents: true,
        creatorFeeCents: true,
        totalCents: true,
        amountCents: true,
        createdAt: true,
        shopId: true,
        productId: true,
        product: {
          select: {
            title: true,
            priceCents: true,
            quantity: true,
            images: true,
            currency: true,
          },
        },
        shop: {
          select: { id: true, name: true, ownerUserId: true, fxCdfPerUsd: true, fxKwPerUsd: true },
        },
        buyer: { select: { id: true, name: true } },
      },
      orderBy: { createdAt: "desc" },
    }),
  );
  return rows.map(toUsdOrder) as OrderRow[];
}

/**
 * Les rapports additionnent des commandes de plusieurs monnaies et affichent des
 * dollars : chaque montant est donc ramené en USD au taux de sa boutique.
 */
export function toUsdOrder<
  T extends {
    productCents: number;
    shippingCents: number;
    protectionFeeCents: number;
    saleFeeCents: number;
    creatorFeeCents: number;
    totalCents: number;
    amountCents: number;
    product: { currency: string; priceCents: number };
    shop: { fxCdfPerUsd: number; fxKwPerUsd: number };
  },
>(order: T): T {
  const fx = shopFxRates(order.shop);
  const usd = (cents: number) => toUsdCents(cents, order.product.currency, fx);
  return {
    ...order,
    productCents: usd(order.productCents),
    shippingCents: usd(order.shippingCents),
    protectionFeeCents: usd(order.protectionFeeCents),
    saleFeeCents: usd(order.saleFeeCents),
    creatorFeeCents: usd(order.creatorFeeCents),
    totalCents: usd(order.totalCents),
    amountCents: usd(order.amountCents),
    product: { ...order.product, priceCents: usd(order.product.priceCents) },
  };
}

export async function loadProductStats(
  shopIds: string[],
  created: Prisma.DateTimeFilter | undefined,
) {
  if (shopIds.length === 0) return [];

  const products = await withDbRetry(() =>
    prisma.product.findMany({
      where: { shopId: { in: shopIds } },
      select: {
        id: true,
        title: true,
        priceCents: true,
        quantity: true,
        status: true,
        images: true,
        shopId: true,
        currency: true,
        shop: { select: { name: true, fxCdfPerUsd: true, fxKwPerUsd: true } },
      },
      orderBy: { updatedAt: "desc" },
    }),
  );

  const soldGroups = await withDbRetry(() =>
    prisma.order.groupBy({
      by: ["productId"],
      where: {
        shopId: { in: shopIds },
        status: { in: COMPLETED },
        createdAt: created,
      },
      _count: { _all: true },
      _sum: { productCents: true, amountCents: true },
    }),
  );

  const soldMap = new Map(
    soldGroups.map((g) => [
      g.productId,
      {
        soldQty: g._count._all,
        soldCents: g._sum.productCents || g._sum.amountCents || 0,
      },
    ]),
  );

  return products.map((p) => {
    const fx = shopFxRates(p.shop);
    const raw = soldMap.get(p.id) ?? { soldQty: 0, soldCents: 0 };
    const sold = { soldQty: raw.soldQty, soldCents: toUsdCents(raw.soldCents, p.currency, fx) };
    const stockQty = Math.max(0, p.quantity);
    const unsoldCents = toUsdCents(stockQty * p.priceCents, p.currency, fx);
    return {
      id: p.id,
      title: p.title,
      shopId: p.shopId,
      shopName: p.shop.name,
      priceCents: toUsdCents(p.priceCents, p.currency, fx),
      stockQty,
      status: p.status,
      image: mediaCoverUrl(p.images),
      soldQty: sold.soldQty,
      soldCents: sold.soldCents,
      unsoldCents,
      /** Potentiel total stock + déjà vendu (période). */
      potentialCents: sold.soldCents + unsoldCents,
    };
  });
}

export async function loadAttentionItems(
  shopIds: string[],
  created: Prisma.DateTimeFilter | undefined,
) {
  if (shopIds.length === 0) {
    return {
      cancelled: [] as AttentionOrder[],
      refunded: [] as AttentionOrder[],
      failed: [] as AttentionOrder[],
      openIssues: [] as AttentionIssue[],
    };
  }

  const [cancelled, refunded, failed, openIssues] = await Promise.all([
    withDbRetry(() =>
      prisma.order.findMany({
        where: { shopId: { in: shopIds }, status: "CANCELLED", createdAt: created },
        take: 40,
        orderBy: { updatedAt: "desc" },
        select: attentionOrderSelect,
      }),
    ),
    withDbRetry(() =>
      prisma.order.findMany({
        where: { shopId: { in: shopIds }, status: "REFUNDED", createdAt: created },
        take: 40,
        orderBy: { updatedAt: "desc" },
        select: attentionOrderSelect,
      }),
    ),
    withDbRetry(() =>
      prisma.order.findMany({
        where: { shopId: { in: shopIds }, status: "FAILED", createdAt: created },
        take: 20,
        orderBy: { updatedAt: "desc" },
        select: attentionOrderSelect,
      }),
    ),
    withDbRetry(() =>
      prisma.orderIssue.findMany({
        where: {
          shopId: { in: shopIds },
          status: { in: ["OPEN", "SELLER_REPLIED"] },
          createdAt: created,
        },
        take: 30,
        orderBy: { createdAt: "desc" },
        select: {
          id: true,
          orderId: true,
          type: true,
          status: true,
          description: true,
          createdAt: true,
          conversationId: true,
          order: {
            select: {
              totalCents: true,
              product: { select: { title: true } },
              shop: { select: { name: true } },
              buyer: { select: { name: true } },
            },
          },
        },
      }),
    ),
  ]);

  return {
    cancelled: cancelled as AttentionOrder[],
    refunded: refunded as AttentionOrder[],
    failed: failed as AttentionOrder[],
    openIssues: openIssues as AttentionIssue[],
  };
}

const attentionOrderSelect = {
  id: true,
  status: true,
  totalCents: true,
  productCents: true,
  createdAt: true,
  updatedAt: true,
  product: { select: { title: true, images: true } },
  shop: { select: { id: true, name: true } },
  buyer: { select: { id: true, name: true } },
  pickupReceipt: { select: { redeemedAt: true } },
} satisfies Prisma.OrderSelect;

export type AttentionOrder = {
  id: string;
  status: OrderStatus;
  totalCents: number;
  productCents: number;
  createdAt: Date;
  updatedAt: Date;
  product: { title: string; images: string[] };
  shop: { id: string; name: string };
  buyer: { id: string; name: string };
  pickupReceipt: { redeemedAt: Date | null } | null;
};

export type AttentionIssue = {
  id: string;
  orderId: string;
  type: string;
  status: string;
  description: string;
  createdAt: Date;
  conversationId: string | null;
  order: {
    totalCents: number;
    product: { title: string };
    shop: { name: string };
    buyer: { name: string };
  };
};

export async function loadVendorBalances(
  shops: { id: string; name: string; ownerUserId: string | null }[],
) {
  if (shops.length === 0) return [];
  const rows = await withDbRetry(() =>
    prisma.shop.findMany({
      where: { id: { in: shops.map((s) => s.id) } },
      select: {
        id: true,
        fxCdfPerUsd: true,
        fxKwPerUsd: true,
        owner: {
          select: {
            name: true,
            wallet: { select: WALLET_BALANCE_SELECT },
          },
        },
      },
    }),
  );
  const byId = new Map(rows.map((row) => [row.id, row]));

  return shops.map((s) => {
    const row = byId.get(s.id);
    return {
      shopId: s.id,
      shopName: s.name,
      ownerUserId: s.ownerUserId,
      ownerName: row?.owner?.name ?? null,
      // Toutes monnaies : un vendeur payé en francs n'a rien en dollars.
      balanceCents: walletUsdCents(row?.owner?.wallet ?? {}, shopFxRates(row)),
    };
  });
}
