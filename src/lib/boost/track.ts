/**
 * Événements client ShipBoost (impression visible, temps visible, clic,
 * visite boutique), tous adossés à un jeton de placement signé.
 *
 * Garanties (testées dans scripts/test-shipboost.ts) :
 *  - jeton forgé, expiré, d'un autre visiteur → ignoré ;
 *  - une seule impression par placement (serveId unique) → renvoi sans effet ;
 *  - impression seulement si ≥ 50 % visible ≥ 1 s (seuils admin) et plausible
 *    (pas avant 1 s après la réponse de l'API) ;
 *  - campagne finie au moment de la vue → non comptée ;
 *  - le vendeur ne compte pas ses propres vues ;
 *  - plafonds par visiteur / campagne / jour et par heure (anti-abus).
 */
import { randomUUID } from "node:crypto";
import { prisma, withDbRetry } from "@/lib/prisma";
import type { BoostConfig } from "@/lib/boost/config";
import { dayKey, hourKey, verifyServeToken, type VerifiedServe } from "@/lib/boost/viewer";

export type TrackEvent = {
  /** Jeton de placement */
  t: string;
  k: "impression" | "dwell" | "click" | "shop_visit";
  /** Durée visible (ms) */
  ms?: number;
  /** Part visible (%) */
  r?: number;
  /** Heure de l'observation côté client (epoch ms) */
  at?: number;
};

export type TrackResult = {
  impressions: number;
  clicks: number;
  shopVisits: number;
  dwell: number;
  rejected: number;
};

type BoostRow = {
  id: string;
  productId: string;
  startsAt: Date;
  endsAt: Date;
  status: string;
  ownerUserId: string | null;
};

/** Compteur horaire du visiteur ; au-delà du plafond il est marqué et ignoré. */
async function admitViewer(viewer: string, count: number, cfg: BoostConfig, now: Date) {
  const hk = hourKey(now);
  const rows = await prisma.$queryRaw<{ hourEvents: number; flaggedAt: Date | null }[]>`
    INSERT INTO "boost_viewer" ("viewer", "position", "hourKey", "hourEvents", "updatedAt")
    VALUES (${viewer}, 0, ${hk}, ${count}, ${now})
    ON CONFLICT ("viewer") DO UPDATE SET
      "hourEvents" = CASE WHEN "boost_viewer"."hourKey" = EXCLUDED."hourKey"
        THEN "boost_viewer"."hourEvents" + EXCLUDED."hourEvents" ELSE EXCLUDED."hourEvents" END,
      "hourKey" = EXCLUDED."hourKey",
      "updatedAt" = EXCLUDED."updatedAt"
    RETURNING "hourEvents", "flaggedAt"`;
  const row = rows[0];
  if (!row) return false;
  if (row.flaggedAt) return false;
  if (row.hourEvents > cfg.maxEventsPerHour) {
    await prisma.boostViewer.update({ where: { viewer }, data: { flaggedAt: now } });
    return false;
  }
  return true;
}

/**
 * Heure de l'événement côté téléphone, bornée entre l'envoi de la carte et
 * maintenant. L'app regroupe ses envois : sans cette heure, un « J'aime » ou
 * une ouverture de fiche juste après la vue semblait la précéder et n'était
 * pas rattaché à la campagne.
 */
export function eventTime(serve: Pick<VerifiedServe, "servedAt">, ev: Pick<TrackEvent, "at">, now: Date) {
  return Math.min(
    now.getTime(),
    Math.max(serve.servedAt * 1000, Number.isFinite(ev.at) ? Number(ev.at) : now.getTime()),
  );
}

async function countImpression(
  serve: VerifiedServe,
  boost: BoostRow,
  viewer: string,
  ev: TrackEvent,
  platform: string,
  cfg: BoostConfig,
  now: Date,
) {
  const ms = Math.round(ev.ms ?? 0);
  const ratio = Math.round(ev.r ?? 0);
  if (ms < cfg.impressionMinMs || ratio < cfg.impressionMinRatioPct) return false;
  // Plausibilité : la carte ne peut pas avoir été vue 1 s avant d'être servie.
  if (now.getTime() - serve.servedAt * 1000 < cfg.impressionMinMs - 250) return false;
  const seenAtMs = eventTime(serve, ev, now);
  // Campagne terminée (ou suspendue) au moment de la vue : rien n'est compté.
  if (seenAtMs >= boost.endsAt.getTime() || seenAtMs < boost.startsAt.getTime()) return false;
  if (boost.status !== "ACTIVE") return false;

  const today = dayKey(now);
  // Historique (créé si la page servie n'a pas encore fini d'écrire).
  const exp = await prisma.$queryRaw<
    { impressions: number; dayImpressions: number; dayKey: string | null; zoneCity: string | null; zoneCommune: string | null; zoneQuartier: string | null }[]
  >`
    INSERT INTO "boost_user_exposure" ("id", "boostId", "viewer", "dayKey", "createdAt")
    VALUES (${randomUUID()}, ${boost.id}, ${viewer}, ${today}, ${now})
    ON CONFLICT ("boostId", "viewer") DO UPDATE SET "viewer" = EXCLUDED."viewer"
    RETURNING "impressions", "dayImpressions", "dayKey", "zoneCity", "zoneCommune", "zoneQuartier"`;
  const e = exp[0];
  const dayCount = e && e.dayKey === today ? e.dayImpressions : 0;
  if (dayCount >= cfg.maxImpressionsPerDay) return false;
  if ((e?.impressions ?? 0) >= cfg.maxImpressionsTotal) return false;

  const inserted = await prisma.boostImpression.createMany({
    data: [
      {
        boostId: boost.id,
        viewer,
        serveId: serve.serveId,
        position: serve.position,
        scrollsSince: serve.since >= 0 ? serve.since : null,
        repeat: (e?.impressions ?? 0) + 1,
        visibleMs: Math.min(ms, 120_000),
        ratioPct: Math.min(100, ratio),
        platform,
        zoneCity: e?.zoneCity ?? null,
        zoneCommune: e?.zoneCommune ?? null,
        zoneQuartier: e?.zoneQuartier ?? null,
        servedAt: new Date(serve.servedAt * 1000),
        createdAt: new Date(seenAtMs),
      },
    ],
    skipDuplicates: true,
  });
  if (inserted.count !== 1) return false; // déjà compté (renvoi, double envoi)

  const after = await prisma.$queryRaw<{ impressions: number }[]>`
    UPDATE "boost_user_exposure" SET
      "impressions" = "impressions" + 1,
      "dayImpressions" = CASE WHEN "dayKey" = ${today} THEN "dayImpressions" + 1 ELSE 1 END,
      "dayServed" = CASE WHEN "dayKey" = ${today} THEN "dayServed" ELSE 0 END,
      "dayClicks" = CASE WHEN "dayKey" = ${today} THEN "dayClicks" ELSE 0 END,
      "dayKey" = ${today},
      "firstSeenAt" = COALESCE("firstSeenAt", ${now}),
      "lastSeenAt" = ${now}
    WHERE "boostId" = ${boost.id} AND "viewer" = ${viewer}
    RETURNING "impressions"`;
  const firstForViewer = (after[0]?.impressions ?? 1) === 1;
  await prisma.$executeRaw`
    UPDATE "shop_boost" SET
      "impressions" = "impressions" + 1,
      "reach" = "reach" + ${firstForViewer ? 1 : 0},
      "visibleSec" = "visibleSec" + ${Math.round(Math.min(ms, 120_000) / 1000)},
      "firstImpressionAt" = COALESCE("firstImpressionAt", ${now}),
      "updatedAt" = ${now}
    WHERE "id" = ${boost.id}`;
  await prisma.boostDailyStat.upsert({
    where: { boostId_day: { boostId: boost.id, day: today } },
    create: { boostId: boost.id, day: today, impressions: 1, reach: firstForViewer ? 1 : 0 },
    update: {
      impressions: { increment: 1 },
      ...(firstForViewer ? { reach: { increment: 1 } } : {}),
    },
  });
  return true;
}

async function countDwell(serve: VerifiedServe, boost: BoostRow, ev: TrackEvent) {
  const ms = Math.min(120_000, Math.max(0, Math.round(ev.ms ?? 0)));
  const row = await prisma.boostImpression.findUnique({
    where: { serveId: serve.serveId },
    select: { id: true, visibleMs: true },
  });
  if (!row || ms <= row.visibleMs) return false;
  const updated = await prisma.boostImpression.updateMany({
    where: { id: row.id, visibleMs: row.visibleMs },
    data: { visibleMs: ms },
  });
  if (updated.count !== 1) return false;
  const deltaSec = Math.round(ms / 1000) - Math.round(row.visibleMs / 1000);
  if (deltaSec > 0) {
    await prisma.shopBoost.update({
      where: { id: boost.id },
      data: { visibleSec: { increment: deltaSec } },
    });
  }
  return true;
}

async function countInteraction(
  serve: VerifiedServe,
  boost: BoostRow,
  viewer: string,
  kind: "CLICK" | "SHOP_VISIT",
  ev: TrackEvent,
  cfg: BoostConfig,
  now: Date,
) {
  if (now.getTime() >= boost.endsAt.getTime() + 60 * 60_000) return false;
  const today = dayKey(now);
  if (kind === "CLICK") {
    const exp = await prisma.boostUserExposure.findUnique({
      where: { boostId_viewer: { boostId: boost.id, viewer } },
      select: { dayKey: true, dayClicks: true },
    });
    const clicksToday = exp?.dayKey === today ? exp.dayClicks : 0;
    if (clicksToday >= cfg.maxClicksPerDay) return false;
  }
  const dedupeKey =
    kind === "CLICK"
      ? `click:${serve.serveId}`
      : `shop:${boost.id}:${viewer}:${today}`;
  const inserted = await prisma.boostInteraction.createMany({
    data: [
      {
        boostId: boost.id,
        viewer,
        kind,
        dedupeKey,
        serveId: serve.serveId,
        source: "CLIENT",
        createdAt: new Date(eventTime(serve, ev, now)),
      },
    ],
    skipDuplicates: true,
  });
  if (inserted.count !== 1) return false;
  if (kind === "CLICK") {
    await prisma.$executeRaw`
      UPDATE "boost_user_exposure" SET
        "clicks" = "clicks" + 1,
        "dayClicks" = CASE WHEN "dayKey" = ${today} THEN "dayClicks" + 1 ELSE 1 END
      WHERE "boostId" = ${boost.id} AND "viewer" = ${viewer}`;
    await prisma.shopBoost.update({
      where: { id: boost.id },
      data: { clicks: { increment: 1 } },
    });
    await prisma.boostDailyStat.upsert({
      where: { boostId_day: { boostId: boost.id, day: today } },
      create: { boostId: boost.id, day: today, clicks: 1 },
      update: { clicks: { increment: 1 } },
    });
  } else {
    await prisma.shopBoost.update({
      where: { id: boost.id },
      data: { shopVisits: { increment: 1 } },
    });
    await prisma.boostDailyStat.upsert({
      where: { boostId_day: { boostId: boost.id, day: today } },
      create: { boostId: boost.id, day: today, engagements: 1 },
      update: { engagements: { increment: 1 } },
    });
  }
  return true;
}

/**
 * @param viewers identités possibles du visiteur (compte, puis installation) :
 * un jeton servi avant la connexion reste valable juste après.
 */
export async function processTrackEvents(input: {
  events: TrackEvent[];
  viewers: string[];
  userId: string | null;
  platform: string;
  cfg: BoostConfig;
  now?: Date;
}): Promise<TrackResult> {
  const now = input.now ?? new Date();
  const result: TrackResult = { impressions: 0, clicks: 0, shopVisits: 0, dwell: 0, rejected: 0 };
  const verified: Array<{ ev: TrackEvent; serve: VerifiedServe; viewer: string }> = [];
  for (const ev of input.events) {
    let ok: { serve: VerifiedServe; viewer: string } | null = null;
    for (const viewer of input.viewers) {
      const serve = verifyServeToken(ev.t, viewer, { ttlHours: input.cfg.tokenTtlHours, nowMs: now.getTime() });
      if (serve) {
        ok = { serve, viewer };
        break;
      }
    }
    if (ok) verified.push({ ev, ...ok });
    else result.rejected += 1;
  }
  if (!verified.length) return result;

  const primary = verified[0]!.viewer;
  if (!(await admitViewer(primary, verified.length, input.cfg, now))) {
    result.rejected += verified.length;
    return result;
  }

  const ids = [...new Set(verified.map((v) => v.serve.boostId))];
  const boosts = await withDbRetry(() =>
    prisma.shopBoost.findMany({
      where: { id: { in: ids } },
      select: {
        id: true,
        productId: true,
        startsAt: true,
        endsAt: true,
        status: true,
        shop: { select: { ownerUserId: true } },
      },
    }),
  );
  const byId = new Map<string, BoostRow>(
    boosts.map((b) => [
      b.id,
      {
        id: b.id,
        productId: b.productId,
        startsAt: b.startsAt,
        endsAt: b.endsAt,
        status: b.status,
        ownerUserId: b.shop.ownerUserId,
      },
    ]),
  );

  // Impressions avant le temps visible et les clics du même lot.
  const order = { impression: 0, dwell: 1, click: 2, shop_visit: 3 } as const;
  verified.sort((a, b) => order[a.ev.k] - order[b.ev.k]);
  for (const { ev, serve, viewer } of verified) {
    const boost = byId.get(serve.boostId);
    if (!boost || boost.productId !== serve.productId) {
      result.rejected += 1;
      continue;
    }
    if (input.userId && boost.ownerUserId === input.userId) {
      result.rejected += 1; // le vendeur ne gonfle pas ses propres stats
      continue;
    }
    try {
      let counted = false;
      if (ev.k === "impression") {
        counted = await countImpression(serve, boost, viewer, ev, input.platform, input.cfg, now);
        if (counted) result.impressions += 1;
      } else if (ev.k === "dwell") {
        counted = await countDwell(serve, boost, ev);
        if (counted) result.dwell += 1;
      } else if (ev.k === "click") {
        counted = await countInteraction(serve, boost, viewer, "CLICK", ev, input.cfg, now);
        if (counted) result.clicks += 1;
      } else {
        counted = await countInteraction(serve, boost, viewer, "SHOP_VISIT", ev, input.cfg, now);
        if (counted) result.shopVisits += 1;
      }
      if (!counted) result.rejected += 1;
    } catch (error) {
      result.rejected += 1;
      console.error("[boost/track]", error instanceof Error ? error.message : error);
    }
  }
  return result;
}
