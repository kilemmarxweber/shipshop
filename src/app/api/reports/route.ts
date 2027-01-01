import { NextResponse } from "next/server";
import {
  buildHourHeat,
  buildSeries,
  buildWeekdayHeat,
  loadAttentionItems,
  loadOrdersForShops,
  loadProductStats,
  loadVendorBalances,
  reportRange,
  resolveReportScope,
  sellerNetCents,
  summarizeOrders,
} from "@/lib/reports";
import { getSession } from "@/lib/session";
import { loadFunnelSummary, loadWantedIntent } from "@/lib/commerce-funnel";

/**
 * Rapport analytics :
 * - owner Kuetu Shop → toutes les boutiques + soldes + alertes
 * - vendeur → ses boutiques (1..N) uniquement
 */
export async function GET(req: Request) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }

  try {
    const url = new URL(req.url);
    const { period, label, from, to, created, tz } = reportRange(url.searchParams);
    const shopIdParam = url.searchParams.get("shopId");

    const scope = await resolveReportScope(session.user.id);
    if (scope.shops.length === 0) {
      return NextResponse.json({
        role: scope.isOwner ? "owner" : "vendor",
        period,
        periodLabel: label,
        shops: [],
        summary: summarizeOrders([]),
        series: [],
        weekdayHeat: buildWeekdayHeat([]),
        hourHeat: buildHourHeat([]),
        insights: {
          peakWeekday: null,
          peakWeekdayCents: 0,
          peakHour: null,
          peakHourCents: 0,
          sellThrough: 0,
          inventoryValueCents: 0,
          soldInventoryCents: 0,
        },
        products: [],
        vendors: [],
        attention: {
          cancelled: [],
          refunded: [],
          failed: [],
          openIssues: [],
        },
        funnel: { feed: 0, product: 0, purchase: 0, cardToBuyBps: 0, feedToCardBps: 0 },
        wantedIntent: [],
        shopsPro: false,
        selectedShopId: null,
      });
    }

    let shops = scope.shops;
    if (shopIdParam) {
      const allowed = shops.find((s) => s.id === shopIdParam);
      if (!allowed) {
        return NextResponse.json(
          { error: "Business hors de votre périmètre" },
          { status: 403 },
        );
      }
      shops = [allowed];
    }

    const shopIds = shops.map((s) => s.id);
    const [orders, products, attention, balances, funnel, wantedIntent] =
      await Promise.all([
      loadOrdersForShops(shopIds, created),
      loadProductStats(shopIds, created),
      loadAttentionItems(shopIds, created),
      loadVendorBalances(scope.isOwner ? scope.shops : shops),
      loadFunnelSummary(shopIds, created),
      loadWantedIntent(created),
    ]);

    const summary = summarizeOrders(orders);
    const series = buildSeries(orders, from, period, { to, tz });
    // Heures et jours d'achat à l'heure de l'appareil (tz), pas du serveur.
    const weekdayHeat = buildWeekdayHeat(orders, tz);
    const hourHeat = buildHourHeat(orders, period === "day" ? from : null, tz);

    // Liste vendeurs : owner = toutes boutiques ; vendeur = siennes
    const vendorShops = scope.isOwner ? scope.shops : shops;
    const vendorOrders =
      scope.isOwner && shopIdParam
        ? await loadOrdersForShops(
            scope.shops.map((s) => s.id),
            created,
          )
        : orders;

    const byShop = new Map<
      string,
      {
        shopId: string;
        shopName: string;
        soldCents: number;
        feeCents: number;
        creatorFeeCents: number;
        gainCents: number;
        orders: number;
      }
    >();
    for (const s of vendorShops) {
      byShop.set(s.id, {
        shopId: s.id,
        shopName: s.name,
        soldCents: 0,
        feeCents: 0,
        creatorFeeCents: 0,
        gainCents: 0,
        orders: 0,
      });
    }
    for (const o of vendorOrders) {
      if (o.status !== "DELIVERED" && o.status !== "PICKED_UP") continue;
      const row = byShop.get(o.shopId);
      if (!row) continue;
      row.soldCents += o.productCents || o.amountCents || 0;
      row.feeCents += o.saleFeeCents || 0;
      row.creatorFeeCents += o.creatorFeeCents || 0;
      row.gainCents += sellerNetCents(o);
      row.orders += 1;
    }

    const balanceMap = new Map(balances.map((b) => [b.shopId, b]));
    const vendors = [...byShop.values()]
      .map((v) => {
        const bal = balanceMap.get(v.shopId);
        return {
          ...v,
          ownerName: bal?.ownerName ?? null,
          balanceCents: bal?.balanceCents ?? 0,
          profitCents: v.gainCents,
        };
      })
      .sort((a, b) => b.soldCents - a.soldCents);

    // Owner : top 12 plateforme. Vendeur : tous ses produits (budget qté × prix).
    const sortedProducts = [...products].sort(
      (a, b) => b.soldCents - a.soldCents,
    );
    const topProducts = scope.isOwner
      ? sortedProducts.slice(0, 12)
      : sortedProducts;

    const peakWeekday = [...weekdayHeat].sort(
      (a, b) => b.revenueCents - a.revenueCents,
    )[0];
    const peakHour = [...hourHeat].sort(
      (a, b) => b.revenueCents - a.revenueCents,
    )[0];

    return NextResponse.json({
      role: scope.isOwner ? "owner" : "vendor",
      period,
      periodLabel: label,
      from: from?.toISOString() ?? null,
      shops: scope.shops,
      selectedShopId: shopIdParam,
      summary: {
        ...summary,
        /** Owner : frais plateforme ; vendeur : CA. */
        highlightCents: scope.isOwner
          ? summary.platformFeeCents
          : summary.vendorGainCents,
      },
      series,
      weekdayHeat,
      hourHeat,
      insights: {
        peakWeekday: peakWeekday?.day ?? null,
        peakWeekdayCents: peakWeekday?.revenueCents ?? 0,
        peakHour: peakHour?.label ?? null,
        peakHourCents: peakHour?.revenueCents ?? 0,
        sellThrough:
          products.length === 0
            ? 0
            : Math.round(
                (products.reduce((a, p) => a + p.soldQty, 0) /
                  Math.max(
                    1,
                    products.reduce((a, p) => a + p.soldQty + p.stockQty, 0),
                  )) *
                  100,
              ),
        inventoryValueCents: products.reduce((a, p) => a + p.unsoldCents, 0),
        soldInventoryCents: products.reduce((a, p) => a + p.soldCents, 0),
      },
      products: topProducts,
      vendors,
      attention,
      funnel,
      wantedIntent,
      shopsPro: shops.some((s) => s.proUntil && s.proUntil > new Date()),
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Erreur rapport";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
