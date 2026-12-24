import { estimateCourierEta, estimateViaShop, type EtaResult } from "@/lib/delivery-eta";
import { rankByTurn, type Turn } from "@/lib/delivery/fair-turn";
import { CITY_MAX_REACH_KM } from "@/lib/geo/match";
import { prisma, withDbRetry } from "@/lib/prisma";
import { haversineKm } from "@/lib/shipping";

const BUSY_STATUSES = ["ASSIGNED", "FULFILLING", "OUT_FOR_DELIVERY"] as const;

export type CourierProposal = {
  courier: {
    id: string;
    name: string;
    phone: string;
    address: string | null;
    lat: number;
    lng: number;
    zoneId: string | null;
    shopId: string | null;
    companyId: string | null;
    maxWeightGrams: number | null;
  };
  reason: "FREE" | "SAME_AREA" | "NEAREST_BUSY";
  activeOrders: number;
  sameCommuneOrders: number;
  /** Boutique connue : trajet complet, et `pickupKm` = livreur → boutique. */
  eta: EtaResult & { viaShop?: boolean; pickupKm?: number };
  /** Ex aequo avec le premier de la liste pour le tour de rôle. */
  sameTurn: boolean;
};

/**
 * Propose un livreur à tour de rôle (lib/delivery/fair-turn) : libre avant
 * occupé, sa zone d'abord, puis celui qui a eu le moins de courses parmi ceux
 * à peu près aussi proches de la BOUTIQUE (il y récupère le colis).
 * Un livreur occupé part de sa prochaine adresse de livraison.
 * Sans boutique connue : distance à la destination (ancien calcul).
 *
 * Scope : livreurs de la boutique + livreurs plateforme (shopId null), dans la
 * ville de la course seulement : jamais un livreur d'une autre ville ou d'un
 * autre pays, même proche (Kinshasa / Brazzaville).
 */
export async function proposeCouriers(input: {
  destLat: number;
  destLng: number;
  commune?: string | null;
  remoteZone?: boolean;
  shopId?: string | null;
  zoneId?: string | null;
  /** Colis chez un partenaire de destination : ses livreurs, au départ de son point de retrait. */
  depot?: { companyId: string; cityId: string; lat: number; lng: number };
  limit?: number;
  /** Tarif d'une société facturé : seuls ses livreurs. */
  companyId?: string | null;
  /** Sociétés parmi lesquelles ShipShop choisit (celles qui ont un tarif). */
  companyIds?: string[];
  /** Tarif de la boutique facturé : seuls ses livreurs. */
  shopOnly?: boolean;
  /** Livreurs qui ont refusé cette mission. */
  excludeIds?: string[];
  /** Poids connu des colis : écarte un livreur dont la charge maximale est dépassée. */
  weightGrams?: number | null;
  /** Course qui se scanne avec l'application : un livreur avec un compte. */
  withAccount?: boolean;
}): Promise<CourierProposal[]> {
  const couriers = await withDbRetry(() =>
    prisma.courier.findMany({
      where: {
        isAvailable: true,
        archivedAt: null,
        ...(input.excludeIds?.length ? { id: { notIn: input.excludeIds } } : {}),
        ...(input.withAccount ? { userId: { not: null } } : {}),
        ...(input.depot
          ? { companyId: input.depot.companyId }
          : input.companyId
            ? { companyId: input.companyId }
            : input.companyIds
              ? { companyId: { in: input.companyIds } }
            : input.shopOnly && input.shopId
              ? { shopId: input.shopId, companyId: null }
              : input.shopId
                ? { OR: [{ shopId: input.shopId }, { shopId: null }] }
                : {}),
        // Partenariat suspendu ou terminé : ses livreurs ne sont plus proposés.
        AND: [
          {
            OR: [
              { companyId: null },
              { company: { isActive: true, endedAt: null } },
            ],
          },
        ],
      },
      include: {
        zone: { select: { cityId: true } },
        zones: { select: { zoneId: true, zone: { select: { cityId: true } } } },
      },
    }),
  );
  if (couriers.length === 0) return [];

  const shopId = input.depot ? null : input.shopId;
  const shopAt = input.depot ?? (shopId
    ? await withDbRetry(() =>
        prisma.shop.findUnique({ where: { id: shopId }, select: { lat: true, lng: true, cityId: true } }),
      )
    : null);
  const dest = { lat: input.destLat, lng: input.destLng };
  const zoneId = input.zoneId;
  const zone = zoneId
    ? await withDbRetry(() =>
        prisma.deliveryZone.findUnique({ where: { id: zoneId }, select: { cityId: true } }),
      )
    : null;
  const cityId = zone?.cityId ?? shopAt?.cityId ?? null;
  const pickup = shopAt ?? dest;

  const activeOrders = await withDbRetry(() =>
    prisma.order.findMany({
      where: {
        fulfillmentType: "DELIVERY",
        status: { in: [...BUSY_STATUSES] },
        courierId: { not: null },
      },
      select: {
        courierId: true,
        deliveryCommune: true,
        deliveryLat: true,
        deliveryLng: true,
      },
    }),
  );

  const byCourier = new Map<
    string,
    { count: number; communes: string[]; dests: { lat: number; lng: number }[] }
  >();
  for (const o of activeOrders) {
    if (!o.courierId) continue;
    const row = byCourier.get(o.courierId) ?? {
      count: 0,
      communes: [],
      dests: [],
    };
    row.count += 1;
    if (o.deliveryCommune) row.communes.push(o.deliveryCommune);
    if (o.deliveryLat != null && o.deliveryLng != null) {
      row.dests.push({ lat: o.deliveryLat, lng: o.deliveryLng });
    }
    byCourier.set(o.courierId, row);
  }

  const commune = input.commune?.trim().toLowerCase() ?? "";
  const turns = await recentTurns(couriers.map((c) => c.id));
  const proposals: (Turn & { proposal: Omit<CourierProposal, "sameTurn"> })[] = [];

  for (const c of couriers) {
    if (input.weightGrams && c.maxWeightGrams && input.weightGrams > c.maxWeightGrams) continue;
    const lat = c.lastLat ?? c.lat;
    const lng = c.lastLng ?? c.lng;
    // Un livreur sert les villes de toutes ses zones (aucune zone : pas de filtre).
    const cities = new Set([c.zone?.cityId, ...c.zones.map((row) => row.zone.cityId)].filter(Boolean));
    if (cityId && cities.size > 0 && !cities.has(cityId)) continue;
    if (haversineKm(lat, lng, pickup.lat, pickup.lng) > CITY_MAX_REACH_KM) continue;
    const busy = byCourier.get(c.id);
    const activeCount = busy?.count ?? 0;
    const sameCommune = commune
      ? (busy?.communes.filter((x) => x.toLowerCase() === commune).length ?? 0)
      : 0;

    let fromLat = lat;
    let fromLng = lng;
    let reason: CourierProposal["reason"] = "FREE";
    if (activeCount === 0) {
      reason = "FREE";
    } else if (sameCommune > 0) {
      reason = "SAME_AREA";
      const near = busy?.dests[0];
      if (near) {
        fromLat = near.lat;
        fromLng = near.lng;
      }
    } else {
      reason = "NEAREST_BUSY";
      // Occupé : il ne sera libre qu'après sa livraison en cours.
      const next = busy?.dests[0];
      if (shopAt && next) {
        fromLat = next.lat;
        fromLng = next.lng;
      }
    }

    const eta: CourierProposal["eta"] = shopAt
      ? estimateViaShop({ lat: fromLat, lng: fromLng }, shopAt, dest, {
          remoteZone: input.remoteZone,
        })
      : estimateCourierEta(fromLat, fromLng, input.destLat, input.destLng, {
          remoteZone: input.remoteZone,
        });

    const turn = turns.get(c.id);
    proposals.push({
      ownShop: Boolean(input.shopId && c.shopId === input.shopId),
      covers: Boolean(input.zoneId && (c.zoneId === input.zoneId || c.zones.some((row) => row.zoneId === input.zoneId))),
      reason,
      activeOrders: activeCount,
      pickupKm: eta.pickupKm ?? eta.distanceKm,
      recentJobs: turn?.recent ?? 0,
      lastJobAt: turn?.last ?? 0,
      proposal: {
      courier: {
        id: c.id,
        name: c.name,
        phone: c.phone,
        address: c.address ?? null,
        lat,
        lng,
        zoneId: c.zoneId,
        shopId: c.shopId,
        companyId: c.companyId,
        maxWeightGrams: c.maxWeightGrams,
      },
      reason,
      activeOrders: activeCount,
      sameCommuneOrders: sameCommune,
      eta,
      },
    });
  }

  return rankByTurn(proposals)
    .slice(0, input.limit ?? 5)
    .map(({ row, sameTurn }) => ({ ...row.proposal, sameTurn }));
}

/**
 * Courses reçues par livreur. Un refus compte comme un tour pris ; une course
 * qu'on lui a retirée ne compte pas.
 */
async function recentTurns(courierIds: string[]) {
  const where = {
    courierId: { in: courierIds },
    OR: [{ endReason: null }, { endReason: { not: "REASSIGNED" } }],
  };
  const since = new Date(Date.now() - 24 * 3600_000);
  const [last, recent] = await withDbRetry(() =>
    Promise.all([
      prisma.missionAssignment.groupBy({ by: ["courierId"], where, _max: { startedAt: true } }),
      prisma.missionAssignment.groupBy({
        by: ["courierId"],
        where: { ...where, startedAt: { gte: since } },
        _count: { _all: true },
      }),
    ]),
  );
  const count = new Map(recent.map((row) => [row.courierId, row._count._all]));
  return new Map(
    last.map((row) => [row.courierId, { last: row._max.startedAt?.getTime() ?? 0, recent: count.get(row.courierId) ?? 0 }]),
  );
}

export async function findBestCourier(input: {
  destLat: number;
  destLng: number;
  commune?: string | null;
  remoteZone?: boolean;
  shopId?: string | null;
  zoneId?: string | null;
  companyId?: string | null;
  shopOnly?: boolean;
  companyIds?: string[];
  excludeIds?: string[];
  weightGrams?: number | null;
  withAccount?: boolean;
}) {
  const list = await proposeCouriers({ ...input, limit: 1 });
  return list[0] ?? null;
}

/** @deprecated — use findBestCourier */
export async function findNearestCourier(lat: number, lng: number) {
  const best = await findBestCourier({ destLat: lat, destLng: lng });
  if (!best) return null;
  const c = await prisma.courier.findUnique({ where: { id: best.courier.id } });
  return c;
}

export function courierDistanceKm(
  courierLat: number,
  courierLng: number,
  destLat: number,
  destLng: number,
) {
  return Math.round(haversineKm(courierLat, courierLng, destLat, destLng) * 10) / 10;
}

export function formatCourierAssignNote(
  courier: { name: string; address?: string | null },
  eta: {
    distanceKm: number;
    etaText?: string;
    etaMinutes?: number;
    viaShop?: boolean;
    pickupKm?: number;
  },
  reason?: string,
) {
  const addr = courier.address?.trim();
  const etaPart =
    eta.etaText ??
    (eta.etaMinutes != null ? `~${eta.etaMinutes} min` : null);
  return [
    `Livreur auto: ${courier.name}`,
    addr ? `base ${addr}` : null,
    eta.pickupKm != null ? `${eta.pickupKm} km de la boutique` : `${eta.distanceKm} km`,
    etaPart ? `ETA ${etaPart}` : null,
    reason ? `(${reason})` : null,
  ]
    .filter(Boolean)
    .join(" · ");
}
