import { authorizeSpend } from "@/lib/security/wallet-pin/spend";
import { creditTreasury } from "@/lib/platform-ledger";
import { withWalletPin } from "@/lib/security/wallet-pin/guard";
import { refusePendingPasswordChange } from "@/lib/security/money-access";
import { NextResponse } from "next/server";
import { z } from "zod";
import { assertCanManageShop } from "@/lib/shop-access";
import { PRISMA_FEATURES, prisma, withDbRetry } from "@/lib/prisma";
import { closedShopMessage, isShopOpen, SHOP_CLOSED_CODE, TYPE_ACTIVE } from "@/lib/shop-open";
import { getSession } from "@/lib/session";
import {
  BOOST_PACKS,
  boostPack,
  boostPackPriceCents,
  boostZoneKey,
  boostZoneLabel,
  type BoostZoneTarget,
} from "@/lib/shop-boost";
import { lockWallet, parseIdempotencyKey } from "@/lib/payments/ledger";
import {
  beginIdempotentInTx,
  completeIdempotentInTx,
  fingerprintPayload,
  IdempotencyKeyReusedError,
} from "@/lib/payments/idempotent-op";
import { drainBucketsData } from "@/lib/wallet-buckets";
import { parseCurrency, shopFxRates, walletCents } from "@/lib/money";
import { loadBoostConfig } from "@/lib/boost/config";
import { summarizeCampaign } from "@/lib/boost/campaigns";
import { normCountry } from "@/lib/boost/geo";
import { invalidateCampaignCache } from "@/lib/boost/serve";

const zoneSchema = z.object({
  country: z.string().max(80).optional().nullable(),
  city: z.string().max(80).optional().nullable(),
  commune: z.string().max(80).optional().nullable(),
  quartier: z.string().max(80).optional().nullable(),
  avenue: z.string().max(120).optional().nullable(),
  /** ShipBoost v2 — tous optionnels (anciennes versions de l'app inchangées) */
  province: z.string().max(80).optional().nullable(),
  /** Rayon autour d'un point choisi par le vendeur (sa boutique, un lieu) */
  lat: z.number().min(-90).max(90).optional().nullable(),
  lng: z.number().min(-180).max(180).optional().nullable(),
  radiusKm: z.number().min(0.5).max(100).optional().nullable(),
  /** Zone stricte : aucun élargissement de secours */
  strict: z.boolean().optional(),
});

/** Sans clé : le même boost payé deux fois de suite est un double envoi. */
const DUPLICATE_WINDOW_MS = 60_000;

class DuplicateBoostError extends Error {
  constructor() {
    super("Ce boost vient d'être payé : patientez une minute avant de le reprendre");
  }
}

const zonesKey = (zones: BoostZoneTarget[]) => zones.map(boostZoneKey).sort().join("|");

const schema = z.object({
  days: z.union([
    z.literal(1),
    z.literal(3),
    z.literal(7),
    z.literal(30),
    z.literal(180),
    z.literal(365),
  ]),
  zone: zoneSchema.optional(),
  zones: z.array(zoneSchema).max(50).optional(),
  /**
   * Total affiché au vendeur dans la confirmation : si le prix a changé entre
   * l'affichage et le paiement (taux, zones), on refuse au lieu de débiter.
   */
  expectedTotalCents: z.number().int().min(0).optional(),
  /** Objectif d'impressions visibles choisi (sinon estimé d'après la durée) */
  goalImpressions: z.number().int().min(100).max(10_000_000).optional(),
  objective: z.enum(["VISIBILITY", "TRAFFIC", "SALES"]).optional(),
});

function cleanPart(value?: string | null) {
  const v = value?.trim();
  return v ? v : null;
}

function isInsufficientBoostBalance(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return (
    message.includes("Solde insuffisant") ||
    message.includes("Solde du pot insuffisant") ||
    message.includes("Solde vendeur insuffisant")
  );
}

function normalizeZones(body: z.infer<typeof schema>): BoostZoneTarget[] {
  const raw = body.zones?.length ? body.zones : body.zone ? [body.zone] : [];
  const unique = new Map<string, BoostZoneTarget>();
  for (const z of raw) {
    const country = cleanPart(z.country);
    const radius =
      z.radiusKm && typeof z.lat === "number" && typeof z.lng === "number"
        ? { targetLat: z.lat, targetLng: z.lng, targetRadiusKm: z.radiusKm }
        : {};
    const zone: BoostZoneTarget = {
      targetCity: cleanPart(z.city),
      targetCommune: cleanPart(z.commune),
      targetQuartier: cleanPart(z.quartier),
      targetAvenue: cleanPart(z.avenue),
      targetCountry: normCountry(country)?.toUpperCase() ?? null,
      targetProvince: cleanPart(z.province),
      ...radius,
      geoStrict: Boolean(z.strict),
    };
    const hasAny =
      Boolean(country) ||
      Boolean(zone.targetCity) ||
      Boolean(zone.targetCommune) ||
      Boolean(zone.targetQuartier) ||
      Boolean(zone.targetAvenue);
    if (!hasAny) continue;
    if (!country || !zone.targetCity) {
      throw new Error("Pays et ville sont obligatoires pour chaque zone boost");
    }
    unique.set(boostZoneKey(zone), zone);
  }
  return [...unique.values()];
}

const ALL_ZONES: BoostZoneTarget = {
  targetCity: null,
  targetCommune: null,
  targetQuartier: null,
  targetAvenue: null,
};

async function loadContext(productId: string, userId: string) {
  const product = await withDbRetry(() =>
    prisma.product.findUnique({
      where: { id: productId },
      select: {
        id: true,
        shopId: true,
        shop: {
          select: {
            ownerUserId: true,
            isActive: true,
            suspendedAt: true,
            verification: true,
            businessType: TYPE_ACTIVE,
            currency: true,
            fxCdfPerUsd: true,
            fxKwPerUsd: true,
          },
        },
      },
    }),
  );
  if (!product) {
    return { error: NextResponse.json({ error: "Introuvable" }, { status: 404 }) };
  }
  const access = await assertCanManageShop(userId, product.shopId);
  if (!access.ok) {
    return { error: NextResponse.json({ error: "Accès refusé" }, { status: 403 }) };
  }
  const currency = parseCurrency(product.shop.currency);
  const fx = shopFxRates(product.shop);
  return { product, currency, fx };
}

function rowZone(row: Record<string, unknown>): BoostZoneTarget {
  const s = (v: unknown) => (typeof v === "string" ? v : null);
  const n = (v: unknown) => (typeof v === "number" ? v : null);
  return {
    targetCity: s(row.targetCity),
    targetCommune: s(row.targetCommune),
    targetQuartier: s(row.targetQuartier),
    targetAvenue: s(row.targetAvenue),
    targetCountry: s(row.targetCountry),
    targetProvince: s(row.targetProvince),
    targetLat: n(row.targetLat),
    targetLng: n(row.targetLng),
    targetRadiusKm: n(row.targetRadiusKm),
    geoStrict: row.geoStrict === true,
  };
}

/** Boosts actifs + stats + tarifs dans la devise de la boutique. */
export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }
  const { id } = await params;
  const ctx = await loadContext(id, session.user.id);
  if ("error" in ctx) return ctx.error;
  const { product, currency, fx } = ctx;

  const now = new Date();
  const cfg = await loadBoostConfig();
  const [rows, wallet, totals, history] = await Promise.all([
    withDbRetry(() =>
      prisma.shopBoost.findMany({
        where: { productId: id, endsAt: { gt: now }, status: { not: "COMPLETED" } },
        orderBy: { endsAt: "desc" },
      }),
    ),
    // Solde visible uniquement par le propriétaire (pas par l'équipe).
    product.shop.ownerUserId === session.user.id
      ? withDbRetry(() =>
          prisma.wallet.findUnique({ where: { userId: product.shop.ownerUserId! } }),
        )
      : Promise.resolve(null),
    withDbRetry(() =>
      prisma.shopBoost.aggregate({
        where: { productId: id },
        _sum: { impressions: true, clicks: true, budgetCents: true },
        _count: { _all: true },
      }),
    ),
    withDbRetry(() =>
      prisma.shopBoost.findMany({
        where: { productId: id, OR: [{ endsAt: { lte: now } }, { status: "COMPLETED" }] },
        orderBy: { endsAt: "desc" },
        take: 20,
        include: { report: { select: { id: true } } },
      }),
    ),
  ]);

  return NextResponse.json({
    currency,
    walletCents: wallet ? walletCents(wallet, currency) : null,
    packs: BOOST_PACKS.map((p) => ({
      days: p.days,
      priceCents: boostPackPriceCents(p.usdCents, currency, fx),
    })),
    active: rows.map((row) => {
      const zone = rowZone(row as unknown as Record<string, unknown>);
      return {
        id: row.id,
        zoneLabel: boostZoneLabel(zone),
        startsAt: row.startsAt.toISOString(),
        endsAt: row.endsAt.toISOString(),
        days: row.days,
        impressions: row.impressions,
        clicks: row.clicks,
        source: row.source,
        // v2 : progression, statut, estimations (non garanties)
        campaign: summarizeCampaign(row, cfg, now),
      };
    }),
    /** Campagnes terminées (rapport disponible) */
    history: history.map((row) => ({
      ...summarizeCampaign(row, cfg, now),
      hasReport: Boolean(row.report),
    })),
    /** Objectif estimé par jour et par zone (estimation, jamais garantie) */
    goalPerDay: cfg.goalPerDay,
    lifetime: {
      boosts: totals._count._all,
      impressions: totals._sum.impressions ?? 0,
      clicks: totals._sum.clicks ?? 0,
    },
  });
}

async function handlePOST(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }
  const pending = await refusePendingPasswordChange(session.user.id);
  if (pending) return pending;
  const { id } = await params;
  let body: z.infer<typeof schema>;
  try {
    body = schema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "Payload boost invalide" }, { status: 400 });
  }
  const pack = boostPack(body.days);
  if (!pack) {
    return NextResponse.json({ error: "Pack invalide" }, { status: 400 });
  }

  const ctx = await loadContext(id, session.user.id);
  if ("error" in ctx) return ctx.error;
  const { product, currency, fx } = ctx;
  const sellerId = product.shop.ownerUserId;
  if (!sellerId) {
    return NextResponse.json({ error: "Business sans vendeur" }, { status: 400 });
  }
  // Payer pour mettre en avant un article invisible : refusé avant tout débit.
  if (!isShopOpen(product.shop)) {
    return NextResponse.json({ error: closedShopMessage(product.shop), code: SHOP_CLOSED_CODE }, { status: 409 });
  }

  let targetZones: BoostZoneTarget[];
  try {
    targetZones = normalizeZones(body);
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Zones de boost invalides";
    return NextResponse.json({ error: message }, { status: 400 });
  }
  const rows = targetZones.length ? targetZones : [ALL_ZONES];
  // Le pack est facturé dans la devise de la boutique (avant : USD cents
  // débités tels quels en CDF → 3 CDF au lieu de 3 $).
  const unitCents = boostPackPriceCents(pack.usdCents, currency, fx);
  const totalCents = unitCents * rows.length;
  if (
    body.expectedTotalCents !== undefined &&
    body.expectedTotalCents !== totalCents
  ) {
    return NextResponse.json(
      { error: "Le prix a changé : vérifie le récapitulatif et confirme à nouveau." },
      { status: 409 },
    );
  }
  // Absente avec les applications déjà installées.
  const rawKey = req.headers.get("idempotency-key");
  let key: string | null = null;
  if (rawKey) {
    try {
      key = parseIdempotencyKey(rawKey);
    } catch {
      return NextResponse.json({ error: "Clé d’idempotence invalide" }, { status: 400 });
    }
  }
  const addMs = pack.days * 86_400_000;
  // Objectif d'impressions : plafonné au double de l'estimation de la durée
  // (un pack court ne peut pas réclamer l'audience d'un long).
  const boostCfg = await loadBoostConfig();
  const goalFor =
    body.goalImpressions != null
      ? Math.min(body.goalImpressions, pack.days * boostCfg.goalPerDay * 2)
      : null;

  try {
    const result = await prisma.$transaction(async (tx) => {
      const wallet = await tx.wallet.upsert({
        where: { userId: sellerId },
        create: { userId: sellerId, balanceCents: 0, currency: "USD" },
        update: {},
      });
      await lockWallet(tx, wallet.id);
      const locked = await tx.wallet.findUnique({ where: { id: wallet.id } });
      if (!locked) throw new Error("Portefeuille introuvable");
      // Sous le verrou du portefeuille : deux envois simultanés se suivent.
      const op = key && {
        userId: session.user.id,
        scope: "BOOST" as const,
        key,
      };
      if (op) {
        const began = await beginIdempotentInTx(tx, {
          ...op,
          requestHash: fingerprintPayload({ id, days: pack.days, zones: targetZones }),
        });
        if (began.replayed) return { replay: began.replay };
      } else {
        const recent = await tx.walletTransaction.findMany({
          where: {
            walletId: locked.id,
            reference: `BOOST-${id.slice(0, 8)}`,
            amountCents: -totalCents,
            currency,
            createdAt: { gt: new Date(Date.now() - DUPLICATE_WINDOW_MS) },
          },
          select: { metadata: true },
        });
        const wanted = zonesKey(targetZones);
        const twice = recent.some(({ metadata }) => {
          const meta = metadata as { productId?: string; days?: number; zones?: BoostZoneTarget[] } | null;
          return meta?.productId === id && meta.days === pack.days && zonesKey(meta.zones ?? []) === wanted;
        });
        if (twice) throw new DuplicateBoostError();
      }
      if (walletCents(locked, currency) < totalCents) {
        throw new Error("Solde vendeur insuffisant pour ShopBoost");
      }
      await authorizeSpend(tx, session.user.id, currency, totalCents);
      const next = walletCents(locked, currency) - totalCents;
      await tx.wallet.update({
        where: { id: locked.id },
        data: drainBucketsData(locked, currency, totalCents, [
          "VENDOR",
          "BUYER",
          "COURIER",
        ]),
      });
      const paid = await tx.walletTransaction.create({
        data: {
          walletId: locked.id,
          type: "PLATFORM_FEE",
          amountCents: -totalCents,
          currency,
          balanceAfterCents: next,
          provider: "INTERNAL",
          status: "SUCCESS",
          reference: `BOOST-${id.slice(0, 8)}`,
          metadata: {
            productId: id,
            days: pack.days,
            boostCount: rows.length,
            zones: targetZones,
          },
        },
        select: { id: true },
      });
      // Compté dans les gains Kwetu Shop.
      await creditTreasury(tx, {
        amountCents: totalCents,
        currency,
        kind: "BOOST",
        shopId: product.shopId,
        actorUserId: session.user.id,
        fx,
        sourceRef: `wtx:${paid.id}`,
      });

      // Même zone déjà boostée → on prolonge (stats conservées).
      const now = new Date();
      const active = await tx.shopBoost.findMany({
        where: { productId: id, endsAt: { gt: now }, source: "PAID" },
        orderBy: { endsAt: "desc" },
      });
      const activeByZone = new Map<string, (typeof active)[number]>();
      for (const row of active) {
        const key = PRISMA_FEATURES.shopBoostZoneTargeting
          ? boostZoneKey(rowZone(row as unknown as Record<string, unknown>))
          : boostZoneKey(ALL_ZONES);
        if (!activeByZone.has(key)) activeByZone.set(key, row);
      }

      let extended = 0;
      let created = 0;
      const out: Array<{ zoneLabel: string; endsAt: string; extended: boolean }> = [];
      for (const zone of rows) {
        const existing = activeByZone.get(boostZoneKey(zone));
        if (existing) {
          const updated = await tx.shopBoost.update({
            where: { id: existing.id },
            data: {
              endsAt: new Date(existing.endsAt.getTime() + addMs),
              days: { increment: pack.days },
              budgetCents: { increment: unitCents },
              // Objectif choisi : il s'ajoute (sinon il reste estimé d'après la durée).
              ...(existing.goalImpressions != null || goalFor !== null
                ? {
                    goalImpressions:
                      (existing.goalImpressions ?? existing.days * boostCfg.goalPerDay) +
                      (goalFor ?? pack.days * boostCfg.goalPerDay),
                  }
                : {}),
              // Campagne suspendue ou en pause : la prolongation la relance.
              ...(existing.status === "PAUSED" ? {} : { status: "ACTIVE", statusReason: null }),
            },
          });
          extended += 1;
          out.push({
            zoneLabel: boostZoneLabel(zone),
            endsAt: updated.endsAt.toISOString(),
            extended: true,
          });
          continue;
        }
        const row = await tx.shopBoost.create({
          data: {
            shopId: product.shopId,
            productId: id,
            budgetCents: unitCents,
            currency,
            days: pack.days,
            ...(PRISMA_FEATURES.shopBoostZoneTargeting ? zone : {}),
            endsAt: new Date(now.getTime() + addMs),
            objective: body.objective ?? "VISIBILITY",
            goalImpressions: goalFor,
          },
        });
        created += 1;
        out.push({
          zoneLabel: boostZoneLabel(zone),
          endsAt: row.endsAt.toISOString(),
          extended: false,
        });
      }
      const payload = {
        boosts: out,
        extended,
        created,
        balanceAfterCents: next,
        boostCount: rows.length,
        totalCents,
        currency,
      };
      if (op) await completeIdempotentInTx(tx, { ...op, httpStatus: 200, response: payload });
      return { payload };
    });

    if ("replay" in result && result.replay) {
      return NextResponse.json(result.replay.response, { status: result.replay.httpStatus });
    }
    invalidateCampaignCache();
    return NextResponse.json(result.payload);
  } catch (error) {
    if (error instanceof DuplicateBoostError || error instanceof IdempotencyKeyReusedError) {
      return NextResponse.json({ error: error.message }, { status: 409 });
    }
    if (isInsufficientBoostBalance(error)) {
      return NextResponse.json(
        { error: "Solde vendeur insuffisant pour ShopBoost" },
        { status: 400 },
      );
    }
    const message = error instanceof Error ? error.message : "Boost impossible";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export const POST = withWalletPin(["product.boost"], handlePOST);
