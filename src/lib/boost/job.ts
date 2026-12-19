/**
 * Job ShipBoost (worker de notifications, toutes les ~60 s ; secours :
 * /api/notify/tick). Traitement asynchrone, idempotent, par lots :
 *
 *  1. statuts : fin de période ou objectif atteint → COMPLETED ; produit
 *     supprimé / masqué / épuisé → SUSPENDED, puis reprise automatique ;
 *  2. engagement vérifié côté serveur : likes, favoris, partages,
 *     commentaires, ajouts au panier, vues de fiche et temps passé dessus,
 *     relus dans leurs propres tables et
 *     rattachés à une campagne seulement si CE client l'a vue ou cliquée
 *     avant, dans la fenêtre d'attribution ;
 *  3. attribution des commandes (lecture seule de la table des commandes :
 *     rien n'y est modifié), une campagne au plus par commande ;
 *  4. confirmation / annulation des conversions selon l'état de la commande ;
 *  5. alertes vendeur (sans excès) et rapports de fin figés ;
 *  6. archivage : événements bruts purgés après la durée de conservation
 *     (les agrégats journaliers et les rapports restent).
 */
import { prisma, withDbRetry } from "@/lib/prisma";
import { loadBoostConfig, type BoostConfig } from "@/lib/boost/config";
import { sendBoostAlerts } from "@/lib/boost/alerts";
import { freezeBoostReport } from "@/lib/boost/report";
import { invalidateCampaignCache } from "@/lib/boost/serve";
import { dayKey, viewerHashForUser } from "@/lib/boost/viewer";
import { SHEET_VISIT_GAP_MS } from "@/lib/product-sheet";

const BATCH = 1000;
const OVERLAP_MS = 2 * 60_000;

async function cursor(key: string, fallback: Date) {
  const row = await prisma.boostJobState.findUnique({ where: { key } });
  return row?.at ?? fallback;
}

async function setCursor(key: string, at: Date) {
  await prisma.boostJobState.upsert({
    where: { key },
    create: { key, at },
    update: { at },
  });
}

/* ---------------- 1. Statuts ---------------- */

export async function updateBoostStatuses(now: Date, cfg: BoostConfig) {
  const expired = await prisma.$executeRaw`
    UPDATE "shop_boost" SET "status" = 'COMPLETED', "statusReason" = 'expired',
      "statusAt" = ${now}, "endedAt" = "endsAt", "updatedAt" = ${now}
    WHERE "status" IN ('ACTIVE', 'PAUSED', 'SUSPENDED') AND "endsAt" <= ${now}`;
  const goal = cfg.stopOnGoal
    ? await prisma.$executeRaw`
        UPDATE "shop_boost" SET "status" = 'COMPLETED', "statusReason" = 'goal_reached',
          "statusAt" = ${now}, "endedAt" = ${now}, "updatedAt" = ${now}
        WHERE "status" = 'ACTIVE'
          AND "impressions" >= COALESCE("goalImpressions", GREATEST(100, "days" * ${cfg.goalPerDay}))`
    : 0;
  const suspended = await prisma.$executeRaw`
    UPDATE "shop_boost" b SET "status" = 'SUSPENDED', "statusReason" = 'product_unavailable',
      "statusAt" = ${now}, "updatedAt" = ${now}
    FROM "product" p
    WHERE p."id" = b."productId" AND b."status" = 'ACTIVE'
      AND (p."status" <> 'ACTIVE' OR p."quantity" <= 0 OR p."wantedRequestId" IS NOT NULL)`;
  const resumed = await prisma.$executeRaw`
    UPDATE "shop_boost" b SET "status" = 'ACTIVE', "statusReason" = NULL,
      "statusAt" = ${now}, "updatedAt" = ${now}
    FROM "product" p
    WHERE p."id" = b."productId" AND b."status" = 'SUSPENDED'
      AND b."statusReason" = 'product_unavailable' AND b."endsAt" > ${now}
      AND p."status" = 'ACTIVE' AND p."quantity" > 0 AND p."wantedRequestId" IS NULL`;
  const changed = expired + goal + suspended + resumed;
  if (changed) invalidateCampaignCache();
  return { expired, goal, suspended, resumed };
}

/* ---------------- Points de contact (vue / clic) ---------------- */

type Touch = { boostId: string; at: Date; kind: "CLICK" | "VIEW" };

/**
 * Dernier contact publicitaire de chaque visiteur avec les campagnes de
 * chaque produit (clic dans la fenêtre clic, sinon vue dans la fenêtre vue).
 */
async function loadTouches(
  pairs: Array<{ viewer: string; productId: string }>,
  campaignsByProduct: Map<string, string[]>,
  since: Date,
) {
  const viewers = [...new Set(pairs.map((p) => p.viewer))];
  const boostIds = [...new Set(pairs.flatMap((p) => campaignsByProduct.get(p.productId) ?? []))];
  if (!viewers.length || !boostIds.length) return { clicks: [], views: [] };
  const [clicks, views] = await Promise.all([
    prisma.boostInteraction.findMany({
      where: { kind: "CLICK", viewer: { in: viewers }, boostId: { in: boostIds }, createdAt: { gte: since } },
      select: { boostId: true, viewer: true, createdAt: true },
    }),
    prisma.boostImpression.findMany({
      where: { viewer: { in: viewers }, boostId: { in: boostIds }, createdAt: { gte: since } },
      select: { boostId: true, viewer: true, createdAt: true },
    }),
  ]);
  return { clicks, views };
}

export function lastTouch(
  input: {
    viewer: string;
    at: Date;
    boostIds: string[];
    clicks: { boostId: string; viewer: string; createdAt: Date }[];
    views: { boostId: string; viewer: string; createdAt: Date }[];
  },
  cfg: BoostConfig,
): Touch | null {
  const ids = new Set(input.boostIds);
  const t = input.at.getTime();
  const clickFrom = t - cfg.clickWindowDays * 86_400_000;
  const viewFrom = t - cfg.viewWindowHours * 3_600_000;
  let best: Touch | null = null;
  for (const c of input.clicks) {
    if (c.viewer !== input.viewer || !ids.has(c.boostId)) continue;
    const ct = c.createdAt.getTime();
    if (ct > t || ct < clickFrom) continue;
    if (!best || ct > best.at.getTime()) best = { boostId: c.boostId, at: c.createdAt, kind: "CLICK" };
  }
  // Un clic prime sur une simple vue (attribution « après clic »).
  if (best || !cfg.viewAttribution || cfg.viewWindowHours <= 0) return best;
  for (const v of input.views) {
    if (v.viewer !== input.viewer || !ids.has(v.boostId)) continue;
    const vt = v.createdAt.getTime();
    if (vt > t || vt < viewFrom) continue;
    if (!best || vt > best.at.getTime()) best = { boostId: v.boostId, at: v.createdAt, kind: "VIEW" };
  }
  return best;
}

async function campaignsForAttribution(now: Date, cfg: BoostConfig) {
  const rows = await withDbRetry(() =>
    prisma.shopBoost.findMany({
      where: {
        startsAt: { lte: now },
        endsAt: { gte: new Date(now.getTime() - cfg.clickWindowDays * 86_400_000) },
      },
      select: { id: true, productId: true, startsAt: true, shop: { select: { ownerUserId: true } } },
      take: 5000,
    }),
  );
  const byProduct = new Map<string, string[]>();
  const owner = new Map<string, string | null>();
  for (const r of rows) {
    byProduct.set(r.productId, [...(byProduct.get(r.productId) ?? []), r.id]);
    owner.set(r.productId, r.shop.ownerUserId);
  }
  return { byProduct, owner };
}

/* ---------------- 2. Engagement vérifié ---------------- */

type SourceRow = { id: string; userId: string; productId: string; createdAt: Date };

const COUNTER: Record<
  string,
  "likes" | "favorites" | "shares" | "comments" | "addToCarts" | "productViews"
> = {
  LIKE: "likes",
  FAVORITE: "favorites",
  SHARE: "shares",
  COMMENT: "comments",
  ADD_TO_CART: "addToCarts",
  PRODUCT_VIEW: "productViews",
};

/** Clé d'idempotence : une seule fois par visiteur et campagne (par jour pour
 * les commentaires et vues de fiche) — un like/unlike répété ne gonfle rien. */
export function engagementDedupeKey(kind: string, boostId: string, viewer: string, at: Date) {
  if (kind === "COMMENT" || kind === "PRODUCT_VIEW") {
    return `${kind}:${boostId}:${viewer}:${dayKey(at)}`;
  }
  return `${kind}:${boostId}:${viewer}`;
}

async function loadSource(kind: string, productIds: string[], from: Date): Promise<SourceRow[]> {
  const where = { productId: { in: productIds }, createdAt: { gt: from } };
  const select = { id: true, userId: true, productId: true, createdAt: true } as const;
  const opts = { where, select, orderBy: { createdAt: "asc" as const }, take: BATCH };
  switch (kind) {
    case "LIKE":
      return prisma.productLike.findMany(opts);
    case "FAVORITE":
      return prisma.productFavorite.findMany(opts);
    case "SHARE":
      return prisma.productShare.findMany(opts);
    case "COMMENT":
      return prisma.productComment.findMany(opts);
    case "ADD_TO_CART":
      return prisma.cartItem.findMany(opts);
    case "PRODUCT_VIEW": {
      const rows = await prisma.commerceFunnelEvent.findMany({
        where: { ...where, kind: "PRODUCT", userId: { not: null } },
        select,
        orderBy: { createdAt: "asc" },
        take: BATCH,
      });
      return rows.filter((r): r is SourceRow => Boolean(r.userId && r.productId));
    }
    default:
      return [];
  }
}

export async function attributeEngagement(now: Date, cfg: BoostConfig) {
  const { byProduct, owner } = await campaignsForAttribution(now, cfg);
  const productIds = [...byProduct.keys()];
  const out: Record<string, number> = {};
  if (!productIds.length) return out;
  for (const kind of Object.keys(COUNTER)) {
    const key = `engagement:${kind}`;
    const from = new Date(
      (await cursor(key, new Date(now.getTime() - cfg.clickWindowDays * 86_400_000))).getTime() -
        OVERLAP_MS,
    );
    const all = await loadSource(kind, productIds, from);
    // Le vendeur qui like / commente son propre article ne compte pas.
    const rows = all.filter((r) => owner.get(r.productId) !== r.userId);
    let counted = 0;
    if (rows.length) {
      const pairs = rows.map((r) => ({ viewer: viewerHashForUser(r.userId), productId: r.productId }));
      const since = new Date(rows[0]!.createdAt.getTime() - cfg.clickWindowDays * 86_400_000);
      const { clicks, views } = await loadTouches(pairs, byProduct, since);
      for (const r of rows) {
        const viewer = viewerHashForUser(r.userId);
        const touch = lastTouch(
          { viewer, at: r.createdAt, boostIds: byProduct.get(r.productId) ?? [], clicks, views },
          // Engagement : vue ou clic, même si l'admin a coupé l'attribution des achats après vue.
          { ...cfg, viewAttribution: true, viewWindowHours: Math.max(cfg.viewWindowHours, 24) },
        );
        if (!touch) continue;
        const inserted = await prisma.boostInteraction.createMany({
          data: [
            {
              boostId: touch.boostId,
              viewer,
              kind,
              dedupeKey: engagementDedupeKey(kind, touch.boostId, viewer, r.createdAt),
              source: "SERVER",
              createdAt: r.createdAt,
            },
          ],
          skipDuplicates: true,
        });
        if (inserted.count !== 1) continue;
        counted += 1;
        await prisma.shopBoost.update({
          where: { id: touch.boostId },
          data: { [COUNTER[kind]!]: { increment: 1 } },
        });
        const day = dayKey(r.createdAt);
        await prisma.boostDailyStat.upsert({
          where: { boostId_day: { boostId: touch.boostId, day } },
          create: { boostId: touch.boostId, day, engagements: 1 },
          update: { engagements: { increment: 1 } },
        });
      }
    }
    if (all.length) await setCursor(key, all[all.length - 1]!.createdAt);
    out[kind] = counted;
  }
  return out;
}

/**
 * Temps passé sur la fiche, par visite. Une visite n'est lue qu'une fois
 * terminée (plus de reprise possible), donc avec sa durée définitive.
 */
export async function attributeSheetTime(now: Date, cfg: BoostConfig) {
  const { byProduct, owner } = await campaignsForAttribution(now, cfg);
  const productIds = [...byProduct.keys()];
  if (!productIds.length) return { visits: 0, seconds: 0 };
  const key = "engagement:SHEET_TIME";
  const from = await cursor(key, new Date(now.getTime() - cfg.clickWindowDays * 86_400_000));
  const all = await prisma.productSheetVisit.findMany({
    where: {
      productId: { in: productIds },
      lastAt: { gte: from, lt: new Date(now.getTime() - SHEET_VISIT_GAP_MS - 60_000) },
    },
    select: { id: true, userId: true, productId: true, durationMs: true, lastAt: true },
    orderBy: { lastAt: "asc" },
    take: BATCH,
  });
  let visits = 0;
  let seconds = 0;
  const rows = all.filter((r) => r.durationMs > 0 && owner.get(r.productId) !== r.userId);
  if (rows.length) {
    const pairs = rows.map((r) => ({ viewer: viewerHashForUser(r.userId), productId: r.productId }));
    const since = new Date(rows[0]!.lastAt.getTime() - cfg.clickWindowDays * 86_400_000);
    const { clicks, views } = await loadTouches(pairs, byProduct, since);
    for (const r of rows) {
      const viewer = viewerHashForUser(r.userId);
      const touch = lastTouch(
        { viewer, at: r.lastAt, boostIds: byProduct.get(r.productId) ?? [], clicks, views },
        { ...cfg, viewAttribution: true, viewWindowHours: Math.max(cfg.viewWindowHours, 24) },
      );
      if (!touch) continue;
      const inserted = await prisma.boostInteraction.createMany({
        data: [
          {
            boostId: touch.boostId,
            viewer,
            kind: "SHEET_TIME",
            dedupeKey: `SHEET_TIME:${r.id}`,
            valueMs: r.durationMs,
            source: "SERVER",
            createdAt: r.lastAt,
          },
        ],
        skipDuplicates: true, // une visite ne compte que pour une campagne, une fois
      });
      if (inserted.count !== 1) continue;
      const sec = Math.round(r.durationMs / 1000);
      visits += 1;
      seconds += sec;
      await prisma.shopBoost.update({
        where: { id: touch.boostId },
        data: { sheetVisits: { increment: 1 }, sheetSec: { increment: sec } },
      });
    }
  }
  if (all.length) await setCursor(key, all[all.length - 1]!.lastAt);
  return { visits, seconds };
}

/* ---------------- 3–4. Commandes ---------------- */

const CONFIRMED = new Set(["DELIVERED", "PICKED_UP"]);
const CANCELLED = new Set(["FAILED", "REFUNDED", "CANCELLED"]);

export function conversionStatusFor(orderStatus: string) {
  if (CONFIRMED.has(orderStatus)) return "CONFIRMED" as const;
  if (CANCELLED.has(orderStatus)) return "CANCELLED" as const;
  return "PENDING" as const;
}

export async function attributeOrders(now: Date, cfg: BoostConfig) {
  const { byProduct, owner } = await campaignsForAttribution(now, cfg);
  const productIds = [...byProduct.keys()];
  if (!productIds.length) return { attributed: 0, scanned: 0 };
  const key = "orders";
  const from = new Date(
    (await cursor(key, new Date(now.getTime() - cfg.clickWindowDays * 86_400_000))).getTime() -
      OVERLAP_MS,
  );
  const orders = await withDbRetry(() =>
    prisma.order.findMany({
      where: { productId: { in: productIds }, createdAt: { gt: from } },
      select: {
        id: true,
        buyerId: true,
        productId: true,
        productCents: true,
        status: true,
        createdAt: true,
        shop: { select: { currency: true } },
      },
      orderBy: { createdAt: "asc" },
      take: BATCH,
    }),
  );
  let attributed = 0;
  if (orders.length) {
    const eligible = orders.filter((o) => owner.get(o.productId) !== o.buyerId);
    const pairs = eligible.map((o) => ({ viewer: viewerHashForUser(o.buyerId), productId: o.productId }));
    const since = new Date(orders[0]!.createdAt.getTime() - cfg.clickWindowDays * 86_400_000);
    const { clicks, views } = await loadTouches(pairs, byProduct, since);
    for (const o of eligible) {
      const viewer = viewerHashForUser(o.buyerId);
      const touch = lastTouch(
        { viewer, at: o.createdAt, boostIds: byProduct.get(o.productId) ?? [], clicks, views },
        cfg,
      );
      // Pas de contact publicitaire avant l'achat → commande organique.
      if (!touch) continue;
      const status = conversionStatusFor(o.status);
      const inserted = await prisma.boostConversion.createMany({
        data: [
          {
            boostId: touch.boostId,
            orderId: o.id,
            productId: o.productId,
            viewer,
            attribution: touch.kind,
            touchAt: touch.at,
            orderedAt: o.createdAt,
            amountCents: o.productCents,
            currency: o.shop.currency,
            status,
            confirmedAt: status === "CONFIRMED" ? now : null,
          },
        ],
        skipDuplicates: true, // orderId unique : jamais deux fois
      });
      if (inserted.count !== 1) continue;
      attributed += 1;
      await prisma.shopBoost.update({
        where: { id: touch.boostId },
        data: {
          orders: { increment: 1 },
          ...(status === "CONFIRMED" ? { confirmedOrders: { increment: 1 } } : {}),
          ...(status === "CANCELLED"
            ? { cancelledOrders: { increment: 1 } }
            : { revenueCents: { increment: o.productCents } }),
        },
      });
      const day = dayKey(o.createdAt);
      await prisma.boostDailyStat.upsert({
        where: { boostId_day: { boostId: touch.boostId, day } },
        create: {
          boostId: touch.boostId,
          day,
          conversions: 1,
          revenueCents: status === "CANCELLED" ? 0 : o.productCents,
        },
        update: {
          conversions: { increment: 1 },
          ...(status === "CANCELLED" ? {} : { revenueCents: { increment: o.productCents } }),
        },
      });
    }
    await setCursor(key, orders[orders.length - 1]!.createdAt);
  }
  return { attributed, scanned: orders.length };
}

export async function refreshConversions(now: Date) {
  const pending = await prisma.boostConversion.findMany({
    where: { status: "PENDING", orderedAt: { gte: new Date(now.getTime() - 90 * 86_400_000) } },
    select: { id: true, boostId: true, orderId: true, amountCents: true },
    take: BATCH,
  });
  if (!pending.length) return { confirmed: 0, cancelled: 0 };
  const orders = await prisma.order.findMany({
    where: { id: { in: pending.map((p) => p.orderId) } },
    select: { id: true, status: true },
  });
  const statusOf = new Map(orders.map((o) => [o.id, o.status as string]));
  let confirmed = 0;
  let cancelled = 0;
  for (const c of pending) {
    const next = conversionStatusFor(statusOf.get(c.orderId) ?? "CANCELLED");
    if (next === "PENDING") continue;
    // Transition gardée : PENDING → état final une seule fois.
    const moved = await prisma.boostConversion.updateMany({
      where: { id: c.id, status: "PENDING" },
      data: { status: next, confirmedAt: next === "CONFIRMED" ? now : null },
    });
    if (moved.count !== 1) continue;
    if (next === "CONFIRMED") {
      confirmed += 1;
      await prisma.shopBoost.update({
        where: { id: c.boostId },
        data: { confirmedOrders: { increment: 1 } },
      });
    } else {
      cancelled += 1;
      await prisma.shopBoost.update({
        where: { id: c.boostId },
        data: { cancelledOrders: { increment: 1 }, revenueCents: { decrement: c.amountCents } },
      });
    }
  }
  return { confirmed, cancelled };
}

/* ---------------- 5. Rapports ---------------- */

export async function generateDueReports(now: Date, cfg: BoostConfig) {
  const due = await prisma.shopBoost.findMany({
    where: { status: "COMPLETED", report: null, endedAt: { gte: new Date(now.getTime() - 60 * 86_400_000) } },
    select: { id: true },
    take: 50,
  });
  let generated = 0;
  for (const b of due) {
    if (await freezeBoostReport(b.id, cfg).catch(() => null)) generated += 1;
  }
  // Commandes confirmées après la fin : rapport rafraîchi pendant la fenêtre clic.
  const refresh = await prisma.boostReport.findMany({
    where: {
      generatedAt: { lt: new Date(now.getTime() - 6 * 3_600_000) },
      boost: { endedAt: { gte: new Date(now.getTime() - (cfg.clickWindowDays + 14) * 86_400_000) } },
    },
    select: { boostId: true },
    take: 20,
  });
  for (const r of refresh) await freezeBoostReport(r.boostId, cfg).catch(() => null);
  return { generated, refreshed: refresh.length };
}

/* ---------------- 6. Archivage ---------------- */

export async function archiveOldEvents(now: Date, cfg: BoostConfig) {
  const last = await cursor("archive", new Date(0));
  if (now.getTime() - last.getTime() < 6 * 3_600_000) return null;
  const before = new Date(now.getTime() - cfg.retentionDays * 86_400_000);
  const [impressions, interactions, sheetVisits, exposures] = await Promise.all([
    prisma.boostImpression.deleteMany({ where: { createdAt: { lt: before } } }),
    prisma.boostInteraction.deleteMany({ where: { createdAt: { lt: before } } }),
    prisma.productSheetVisit.deleteMany({ where: { lastAt: { lt: before } } }),
    prisma.boostUserExposure.deleteMany({
      where: { boost: { endsAt: { lt: before } } },
    }),
  ]);
  await setCursor("archive", now);
  return {
    impressions: impressions.count,
    interactions: interactions.count,
    sheetVisits: sheetVisits.count,
    exposures: exposures.count,
  };
}

export async function runBoostJob(opts: { now?: Date } = {}) {
  const now = opts.now ?? new Date();
  const cfg = await loadBoostConfig();
  const statuses = await updateBoostStatuses(now, cfg);
  const engagement = await attributeEngagement(now, cfg);
  const sheetTime = await attributeSheetTime(now, cfg);
  const orders = await attributeOrders(now, cfg);
  const conversions = await refreshConversions(now);
  // Rapport figé avant l'alerte « terminée · rapport disponible ».
  const reports = await generateDueReports(now, cfg);
  const alerts = await sendBoostAlerts(now, cfg);
  const archived = await archiveOldEvents(now, cfg);
  return { statuses, engagement, sheetTime, orders, conversions, alerts, reports, archived };
}
