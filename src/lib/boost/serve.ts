/**
 * Diffusion ShipBoost dans le fil (couche base de données).
 *
 * Coût par page de fil (pas par scroll) : campagnes actives depuis un cache
 * mémoire (30 s), puis 2 lectures indexées (position du visiteur + son
 * historique pour les campagnes candidates). Les écritures (opportunités,
 * historique, position) partent sans bloquer la réponse.
 *
 * Une réponse API n'est JAMAIS comptée comme impression : on ne compte ici
 * que des « opportunités » (served). L'impression arrive via /api/boost/track
 * avec le jeton signé, quand la carte a été réellement visible.
 */
import { randomUUID } from "node:crypto";
import { OPEN_SHOP } from "@/lib/shop-open";
import { prisma, withDbRetry } from "@/lib/prisma";
import { loadBoostConfig, type BoostConfig } from "@/lib/boost/config";
import { categoryFilter } from "@/lib/categories";
import {
  planSponsoredSlots,
  type BoostCampaign,
  type ExposureState,
  type SlotPick,
} from "@/lib/boost/engine";
import { matchBoostZone, type ViewerZone } from "@/lib/boost/geo";
import { dayKey, signServeToken, type ViewerIdentity } from "@/lib/boost/viewer";

const CACHE_MS = 30_000;
const MAX_CAMPAIGNS = 2000;

let campaignCache: { at: number; rows: BoostCampaign[] } | null = null;
let loading: Promise<BoostCampaign[]> | null = null;

/** Campagnes servables (statut ACTIVE, période en cours, produit disponible). */
export async function loadActiveCampaigns(force = false): Promise<BoostCampaign[]> {
  if (!force && campaignCache && Date.now() - campaignCache.at < CACHE_MS) {
    return campaignCache.rows;
  }
  loading ??= (async () => {
    const now = new Date();
    const rows = await withDbRetry(() =>
      prisma.shopBoost.findMany({
        where: {
          status: "ACTIVE",
          startsAt: { lte: now },
          endsAt: { gt: now },
          // Disponibilité réelle : produit actif, en stock, hors demande « wanted »
          product: { status: "ACTIVE", quantity: { gt: 0 }, wantedRequestId: null },
          shop: OPEN_SHOP,
        },
        select: {
          id: true,
          productId: true,
          shopId: true,
          priority: true,
          days: true,
          goalImpressions: true,
          impressions: true,
          startsAt: true,
          endsAt: true,
          status: true,
          targetCountry: true,
          targetProvince: true,
          targetCity: true,
          targetCommune: true,
          targetQuartier: true,
          targetAvenue: true,
          targetLat: true,
          targetLng: true,
          targetRadiusKm: true,
          geoStrict: true,
          product: { select: { category: true } },
          shop: { select: { ownerUserId: true } },
        },
        orderBy: { endsAt: "asc" },
        take: MAX_CAMPAIGNS,
      }),
    );
    const out: BoostCampaign[] = rows.map((r) => ({
      id: r.id,
      productId: r.productId,
      shopId: r.shopId,
      ownerUserId: r.shop.ownerUserId,
      category: r.product.category,
      priority: r.priority,
      days: r.days,
      goalImpressions: r.goalImpressions,
      impressions: r.impressions,
      startsAt: r.startsAt,
      endsAt: r.endsAt,
      status: r.status,
      targetCountry: r.targetCountry,
      targetProvince: r.targetProvince,
      targetCity: r.targetCity,
      targetCommune: r.targetCommune,
      targetQuartier: r.targetQuartier,
      targetAvenue: r.targetAvenue,
      targetLat: r.targetLat,
      targetLng: r.targetLng,
      targetRadiusKm: r.targetRadiusKm,
      geoStrict: r.geoStrict,
    }));
    campaignCache = { at: Date.now(), rows: out };
    return out;
  })().finally(() => {
    loading = null;
  });
  return loading;
}

/** Après un changement de statut (job, admin, achat) : relu au prochain appel. */
export function invalidateCampaignCache() {
  campaignCache = null;
}

export type ServedBoost = {
  productId: string;
  boostId: string;
  token: string;
  /** Index d'insertion dans la page (injection) ; null = déjà dans la page */
  index: number | null;
  /** Clé de ligne unique côté client (réapparition d'un même article) */
  rowKey: string;
  /** Règle d'impression visible (admin) : le client la suit sans mise à jour */
  minMs: number;
  minRatioPct: number;
};

type Organic = { id: string; shopId: string; category: string | null };

async function loadViewerState(viewer: string, boostIds: string[]) {
  const [state, exposures] = await Promise.all([
    withDbRetry(() =>
      prisma.boostViewer.findUnique({
        where: { viewer },
        select: { position: true, flaggedAt: true },
      }),
    ),
    boostIds.length
      ? withDbRetry(() =>
          prisma.boostUserExposure.findMany({
            where: { viewer, boostId: { in: boostIds } },
            select: {
              boostId: true,
              served: true,
              impressions: true,
              lastPosition: true,
              nextGap: true,
              dayKey: true,
              dayServed: true,
              dayImpressions: true,
            },
          }),
        )
      : Promise.resolve([] as ExposureState[]),
  ]);
  return {
    position: state?.position ?? 0,
    flagged: Boolean(state?.flaggedAt),
    exposures: new Map(exposures.map((e) => [e.boostId, e])),
  };
}

function persistServing(input: {
  viewer: string;
  pageLength: number;
  picks: Array<Pick<SlotPick, "position" | "nextGap" | "campaign">>;
  zone: ViewerZone;
  today: string;
  now: Date;
}) {
  const { viewer, today, now, zone } = input;
  const zoneData = {
    zoneCity: zone.city?.slice(0, 80) ?? null,
    zoneCommune: zone.commune?.slice(0, 80) ?? null,
    zoneQuartier: zone.quartier?.slice(0, 80) ?? null,
  };
  const work = async () => {
    await prisma.boostViewer.upsert({
      where: { viewer },
      create: { viewer, position: input.pageLength },
      update: { position: { increment: input.pageLength } },
    });
    for (const pick of input.picks) {
      const boostId = pick.campaign.id;
      // Remise à zéro des compteurs du jour si on change de jour (SQL atomique).
      await prisma.$executeRaw`
        INSERT INTO "boost_user_exposure"
          ("id", "boostId", "viewer", "served", "lastPosition", "nextGap", "dayKey",
           "dayServed", "zoneCity", "zoneCommune", "zoneQuartier", "lastServedAt", "createdAt")
        VALUES (${randomUUID()}, ${boostId}, ${viewer}, 1,
          ${pick.position}, ${pick.nextGap}, ${today}, 1, ${zoneData.zoneCity},
          ${zoneData.zoneCommune}, ${zoneData.zoneQuartier}, ${now}, ${now})
        ON CONFLICT ("boostId", "viewer") DO UPDATE SET
          "served" = "boost_user_exposure"."served" + 1,
          "lastPosition" = GREATEST(COALESCE("boost_user_exposure"."lastPosition", 0), EXCLUDED."lastPosition"),
          "nextGap" = EXCLUDED."nextGap",
          "dayServed" = CASE WHEN "boost_user_exposure"."dayKey" = EXCLUDED."dayKey"
            THEN "boost_user_exposure"."dayServed" + 1 ELSE 1 END,
          "dayImpressions" = CASE WHEN "boost_user_exposure"."dayKey" = EXCLUDED."dayKey"
            THEN "boost_user_exposure"."dayImpressions" ELSE 0 END,
          "dayClicks" = CASE WHEN "boost_user_exposure"."dayKey" = EXCLUDED."dayKey"
            THEN "boost_user_exposure"."dayClicks" ELSE 0 END,
          "dayKey" = EXCLUDED."dayKey",
          "zoneCity" = EXCLUDED."zoneCity",
          "zoneCommune" = EXCLUDED."zoneCommune",
          "zoneQuartier" = EXCLUDED."zoneQuartier",
          "lastServedAt" = EXCLUDED."lastServedAt"`;
    }
    const ids = input.picks.map((p) => p.campaign.id);
    if (ids.length) {
      await prisma.shopBoost.updateMany({
        where: { id: { in: ids } },
        data: { served: { increment: 1 } },
      });
      for (const id of ids) {
        await prisma.boostDailyStat.upsert({
          where: { boostId_day: { boostId: id, day: today } },
          create: { boostId: id, day: today, served: 1 },
          update: { served: { increment: 1 } },
        });
      }
    }
  };
  return work;
}

export type ServeResult = {
  /** Articles à insérer (index dans la page fusionnée) */
  inject: ServedBoost[];
  /** Articles organiques déjà dans la page et boostés pour ce visiteur */
  labelled: ServedBoost[];
  /** À lancer après la réponse (opportunités, historique, position) */
  persist: () => Promise<void>;
};

/**
 * Planifie les emplacements sponsorisés d'une page « Pour toi ».
 * Les articles organiques déjà boostés dans la zone gardent l'étiquette et
 * reçoivent aussi un jeton (leur impression visible compte pour la campagne).
 */
export async function serveBoosts(input: {
  identity: ViewerIdentity;
  zone: ViewerZone;
  organic: Organic[];
  category: string | null;
  tasteCategories?: ReadonlySet<string>;
  now?: Date;
  rand?: () => number;
  cfg?: BoostConfig;
}): Promise<ServeResult> {
  const now = input.now ?? new Date();
  const cfg = input.cfg ?? (await loadBoostConfig());
  const today = dayKey(now);
  const campaigns = await loadActiveCampaigns();
  const empty: ServeResult = { inject: [], labelled: [], persist: async () => undefined };
  if (!campaigns.length) return empty;

  const viewer = input.identity.viewer;
  const organicIds = new Set(input.organic.map((p) => p.id));
  // Un ancien article « Mode » boosté reste servi avec le filtre « Vêtements ».
  const wanted = input.category ? categoryFilter(input.category) : null;
  // Historique seulement pour les campagnes qui pourraient être servies.
  const candidates = campaigns.filter(
    (c) =>
      !(input.identity.userId && c.ownerUserId === input.identity.userId) &&
      (!wanted || wanted.includes(c.category ?? "")),
  );
  if (!candidates.length) return empty;
  const state = await loadViewerState(
    viewer,
    candidates.slice(0, 400).map((c) => c.id),
  );
  if (state.flagged) return empty;

  const picks = planSponsoredSlots({
    now,
    today,
    cfg,
    campaigns: candidates.filter((c) => !organicIds.has(c.productId)),
    viewer: { ...input.zone, userId: input.identity.userId },
    exposures: state.exposures,
    basePosition: state.position,
    organic: input.organic,
    category: input.category,
    tasteCategories: input.tasteCategories,
    rand: input.rand,
  });

  // Organiques déjà boostés pour ce visiteur (rang relevé par le classement).
  const labelled: Array<ServedBoost & { position: number; campaign: BoostCampaign }> = [];
  const byProduct = new Map<string, BoostCampaign>();
  for (const c of candidates) {
    if (!organicIds.has(c.productId) || byProduct.has(c.productId)) continue;
    const m = matchBoostZone(c, input.zone, { allowPartial: false, allowFallback: false });
    if (m.ok) byProduct.set(c.productId, c);
  }
  const servedAt = now.getTime() / 1000;
  // Page fusionnée (organiques + insertions dans l'ordre) → position de chaque
  // organique dans le fil du visiteur.
  const mergedOrder: Array<string | null> = input.organic.map((p) => p.id);
  for (const pick of picks) {
    mergedOrder.splice(Math.min(pick.index, mergedOrder.length), 0, null);
  }
  const organicPosition = new Map<string, number>();
  mergedOrder.forEach((id, at) => {
    if (id && !organicPosition.has(id)) organicPosition.set(id, state.position + at);
  });
  input.organic.forEach((p) => {
    const c = byProduct.get(p.id);
    if (!c) return;
    const position = organicPosition.get(p.id) ?? state.position;
    const e = state.exposures.get(c.id);
    const repeat = (e?.served ?? 0) + 1;
    labelled.push({
      productId: p.id,
      boostId: c.id,
      index: null,
      rowKey: p.id,
      minMs: cfg.impressionMinMs,
      minRatioPct: cfg.impressionMinRatioPct,
      position,
      campaign: c,
      token: signServeToken(viewer, {
        boostId: c.id,
        productId: p.id,
        servedAt,
        position,
        since: e?.lastPosition != null ? position - e.lastPosition : -1,
        repeat,
      }),
    });
  });

  const inject: ServedBoost[] = picks.map((p) => ({
    productId: p.campaign.productId,
    boostId: p.campaign.id,
    index: p.index,
    // Même article revenu plus loin : clé de ligne distincte côté client.
    rowKey: `${p.campaign.productId}~${p.position}`,
    minMs: cfg.impressionMinMs,
    minRatioPct: cfg.impressionMinRatioPct,
    token: signServeToken(viewer, {
      boostId: p.campaign.id,
      productId: p.campaign.productId,
      servedAt,
      position: p.position,
      since: p.since,
      repeat: p.repeat,
    }),
  }));

  const pageLength = input.organic.length + picks.length;
  const persist = persistServing({
    viewer,
    pageLength,
    picks: [
      ...picks,
      ...labelled.map((l) => ({
        position: l.position,
        nextGap: cfg.reappearMin,
        campaign: l.campaign,
      })),
    ],
    zone: input.zone,
    today,
    now,
  });
  return {
    inject,
    labelled: labelled.map(
      ({ productId, boostId, index, rowKey, token, minMs, minRatioPct }) => ({
        productId,
        boostId,
        index,
        rowKey,
        token,
        minMs,
        minRatioPct,
      }),
    ),
    persist,
  };
}
