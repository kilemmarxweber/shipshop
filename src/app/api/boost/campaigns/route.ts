import { NextResponse } from "next/server";
import { loadBoostConfig } from "@/lib/boost/config";
import { summarizeCampaign } from "@/lib/boost/campaigns";
import { prisma, withDbRetry } from "@/lib/prisma";
import { getSession } from "@/lib/session";
import { assertCanManageShop } from "@/lib/shop-access";
import { mediaCoverUrl } from "@/lib/media";

/**
 * Tableau de bord ShipBoost du vendeur : campagnes actives, terminées,
 * suspendues, avec progression mesurée et estimation (non garantie).
 * Lecture seule : aucune statistique n'est modifiable par le vendeur.
 *
 *   GET /api/boost/campaigns?shopId=…&bucket=active|ended|suspended&cursor=…
 */
const PAGE = 20;

export async function GET(req: Request) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }
  const url = new URL(req.url);
  const shopId = url.searchParams.get("shopId");
  const bucket = url.searchParams.get("bucket");
  const cursor = url.searchParams.get("cursor");

  let shopIds: string[];
  if (shopId) {
    const access = await assertCanManageShop(session.user.id, shopId);
    if (!access.ok) {
      return NextResponse.json({ error: "Accès refusé" }, { status: 403 });
    }
    shopIds = [shopId];
  } else {
    const shops = await withDbRetry(() =>
      prisma.shop.findMany({
        where: { ownerUserId: session.user.id },
        select: { id: true },
      }),
    );
    shopIds = shops.map((s) => s.id);
  }
  if (!shopIds.length) {
    return NextResponse.json({ campaigns: [], nextCursor: null, totals: null });
  }

  const status =
    bucket === "ended"
      ? { status: "COMPLETED" }
      : bucket === "suspended"
        ? { status: { in: ["SUSPENDED", "PAUSED"] } }
        : bucket === "active"
          ? { status: "ACTIVE" }
          : {};
  const now = new Date();
  const [rows, totals, cfg] = await Promise.all([
    withDbRetry(() =>
      prisma.shopBoost.findMany({
        where: { shopId: { in: shopIds }, ...status },
        orderBy: [{ startsAt: "desc" }, { id: "desc" }],
        take: PAGE + 1,
        ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
        include: {
          product: { select: { id: true, title: true, images: true } },
          report: { select: { id: true } },
        },
      }),
    ),
    withDbRetry(() =>
      prisma.shopBoost.groupBy({
        by: ["status"],
        where: { shopId: { in: shopIds } },
        _count: { _all: true },
        _sum: {
          impressions: true,
          reach: true,
          likes: true,
          orders: true,
          cancelledOrders: true,
          revenueCents: true,
          budgetCents: true,
        },
      }),
    ),
    loadBoostConfig(),
  ]);

  const page = rows.slice(0, PAGE);
  // Rythme des dernières 24 h (estimation de fin plus juste qu'une moyenne).
  const yesterday = new Date(now.getTime() - 86_400_000).toISOString().slice(0, 10);
  const recent = await withDbRetry(() =>
    prisma.boostDailyStat.groupBy({
      by: ["boostId"],
      where: { boostId: { in: page.map((r) => r.id) }, day: { gte: yesterday } },
      _sum: { impressions: true },
    }),
  );
  const perHour = new Map(
    recent.map((r) => [r.boostId, (r._sum.impressions ?? 0) / 48]),
  );

  const count = (s: string) => totals.find((t) => t.status === s)?._count._all ?? 0;
  const sum = (k: keyof NonNullable<(typeof totals)[number]["_sum"]>) =>
    totals.reduce((n, t) => n + (t._sum[k] ?? 0), 0);
  return NextResponse.json({
    campaigns: page.map((row) => ({
      ...summarizeCampaign(row, cfg, now, perHour.get(row.id) ?? null),
      product: {
        id: row.product.id,
        title: row.product.title,
        image: mediaCoverUrl(row.product.images),
      },
      hasReport: Boolean(row.report),
    })),
    nextCursor: rows.length > PAGE ? page[page.length - 1]!.id : null,
    totals: {
      active: count("ACTIVE"),
      ended: count("COMPLETED"),
      suspended: count("SUSPENDED") + count("PAUSED"),
      impressions: sum("impressions"),
      reach: sum("reach"),
      likes: sum("likes"),
      orders: sum("orders") - sum("cancelledOrders"),
      revenueCents: sum("revenueCents"),
      budgetCents: sum("budgetCents"),
    },
  });
}
