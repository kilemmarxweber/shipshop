/**
 * Tournée : plusieurs boutiques de la même ville dans un panier. Un seul
 * livreur et un seul frais (boutique 1 → boutique 2 → client), partagé entre
 * les boutiques pour que chaque annulation rende sa part. Les boutiques qui
 * livrent elles-mêmes et les envois entre villes restent à part.
 */
import type { Prisma } from "@/generated/prisma/client";
import { findBestCourier, proposeCouriers, type CourierProposal } from "@/lib/courier-match";
import { prisma, withDbRetry } from "@/lib/prisma";
import {
  companyRates,
  haversineKm,
  quoteShipping,
  ShippingUnavailableError,
  type ShippingQuote,
  type ShippingQuoteInput,
} from "@/lib/shipping";

export type RoundStop = { shopId: string; shippingCents: number; quote: ShippingQuote };
export type RoundPlan = {
  companyId: string | null;
  courier: CourierProposal | null;
  distanceKm: number;
  totalCents: number;
  /** Dans l'ordre de passage. */
  stops: RoundStop[];
};

type Point = { lat: number; lng: number };
const kmBetween = (a: Point, b: Point) => haversineKm(a.lat, a.lng, b.lat, b.lng);
const routeKm = (points: Point[], dest: Point) =>
  points.reduce((sum, point, i) => sum + kmBetween(point, points[i + 1] ?? dest), 0);

function permutations<T>(items: T[]): T[][] {
  if (items.length < 2) return [items];
  return items.flatMap((head, i) =>
    permutations([...items.slice(0, i), ...items.slice(i + 1)]).map((rest) => [head, ...rest]),
  );
}

/** Ordre de passage le plus court qui finit chez le client. */
export function shortestRoute<T extends Point>(stops: T[], dest: Point): T[] {
  if (stops.length <= 6) {
    return permutations(stops).reduce((best, route) => (routeKm(route, dest) < routeKm(best, dest) ? route : best));
  }
  // Au-delà : de la boutique la plus éloignée, toujours vers la plus proche.
  const left = [...stops].sort((a, b) => kmBetween(b, dest) - kmBetween(a, dest));
  const route = [left.shift()!];
  while (left.length > 0) {
    const last = route[route.length - 1]!;
    left.sort((a, b) => kmBetween(last, a) - kmBetween(last, b));
    route.push(left.shift()!);
  }
  return route;
}

/** Null : moins de deux boutiques à regrouper, chacune garde son tarif. */
export async function planRound(
  input: Omit<ShippingQuoteInput, "shopId"> & { shopIds: string[] },
): Promise<RoundPlan | null> {
  const { shopIds, ...to } = input;
  const unique = [...new Set(shopIds)];
  if (unique.length < 2) return null;
  const quoted = await Promise.all(
    unique.map(async (shopId) => {
      try {
        const quote = await quoteShipping({ ...to, shopId });
        return quote.provider === "SHOP" ? [] : [{ shopId, quote, lat: quote.shopLat, lng: quote.shopLng }];
      } catch (error) {
        // Autre ville, ville non desservie : pas dans la tournée.
        if (error instanceof ShippingUnavailableError) return [];
        throw error;
      }
    }),
  );
  const local = quoted.flat();
  if (local.length < 2) return null;

  const first = local[0]!.quote;
  const dest = { lat: first.destLat, lng: first.destLng };
  const route = shortestRoute(local, dest);
  const distanceKm = Math.max(0.5, routeKm(route, dest));

  // ShipShop choisit le livreur, puis la société de ce livreur fixe le tarif.
  const rates = await companyRates(first.cityId);
  const search = {
    destLat: dest.lat,
    destLng: dest.lng,
    commune: first.commune,
    zoneId: first.zoneId,
    remoteZone: first.kind === "REMOTE",
    shopId: route[0]!.shopId,
  };
  const carriers = rates.length
    ? await proposeCouriers({ ...search, companyIds: rates.map((rate) => rate.companyId), limit: 1 })
    : [];
  const courier = carriers[0] ?? (await findBestCourier(search));
  const rate = rates.find((row) => row.companyId === courier?.courier.companyId) ?? null;

  const billedKm = Math.ceil(distanceKm);
  const price = rate
    ? rate.baseCents + billedKm * rate.ratePerKmCents
    : first.pricingMode === "PER_KM"
      ? first.baseCents + billedKm * first.ratePerKmCents
      : first.shippingCents;
  // Jamais plus cher que des livraisons séparées.
  const totalCents = Math.min(price, route.reduce((sum, stop) => sum + stop.quote.shippingCents, 0));
  const share = Math.floor(totalCents / route.length);
  const rest = totalCents - share * route.length;

  return {
    companyId: rate?.companyId ?? null,
    courier,
    distanceKm: Math.round(distanceKm * 10) / 10,
    totalCents,
    stops: route.map((stop, i) => ({
      shopId: stop.shopId,
      quote: stop.quote,
      shippingCents: share + (i < rest ? 1 : 0),
    })),
  };
}

/** Ce que l'achat d'une boutique de la tournée doit reprendre. */
export function roundOption(round: RoundPlan | null, shopId: string, id: string) {
  const stop = round?.stops.find((row) => row.shopId === shopId);
  if (!round || !stop) return undefined;
  return {
    id,
    quote: stop.quote,
    shippingCents: stop.shippingCents,
    companyId: round.companyId,
    courier: round.courier,
  };
}

export type RoundOption = NonNullable<ReturnType<typeof roundOption>>;

const CLOSED = ["CANCELLED", "REFUNDED", "FAILED"] as const;

/** Livreur déjà sur la tournée, s'il peut encore prendre une course. */
export async function roundCourier(order: {
  id: string;
  roundId: string;
  shopId: string;
  destLat: number;
  destLng: number;
  commune?: string | null;
  zoneId?: string | null;
  remoteZone?: boolean;
}) {
  const sibling = await withDbRetry(() =>
    prisma.order.findFirst({
      where: { roundId: order.roundId, id: { not: order.id }, courierId: { not: null }, status: { notIn: [...CLOSED] } },
      select: { courierId: true },
    }),
  );
  if (!sibling) return null;
  const list = await proposeCouriers({ ...order, limit: 500 });
  return list.find((row) => row.courier.id === sibling.courierId) ?? null;
}

/**
 * La tournée suit son livreur : les autres colis pas encore retirés changent
 * avec celui-ci. Un livreur de boutique ne fait que sa boutique : sa commande
 * sort alors de la tournée. Renvoie les autres commandes déplacées.
 */
export async function moveRound(
  tx: Prisma.TransactionClient,
  order: { id: string; roundId: string | null; courierId: string | null },
  courier: { id: string; name: string; shopId: string | null; companyId: string | null },
  eta: { courierDistanceKm?: number; etaMinutes?: number; etaAt?: Date },
  actorUserId: string,
) {
  if (!order.roundId || courier.id === order.courierId) return [];
  if (courier.shopId && !courier.companyId) {
    await tx.order.update({ where: { id: order.id }, data: { roundId: null } });
    return [];
  }
  const others = await tx.order.findMany({
    where: {
      roundId: order.roundId,
      id: { not: order.id },
      courierId: order.courierId,
      courierPickedUpAt: null,
      status: { in: ["PAID", "ASSIGNED", "FULFILLING"] },
    },
    select: { id: true, status: true },
  });
  for (const other of others) {
    const status = other.status === "FULFILLING" ? "FULFILLING" : "ASSIGNED";
    await tx.order.update({
      where: { id: other.id },
      data: { courierId: courier.id, status, deliveryStage: "ASSIGNED", deliveryStageAt: new Date(), ...eta },
    });
    await tx.deliveryEvent.create({
      data: { orderId: other.id, status, note: `Tournée reprise par ${courier.name}`, actorUserId },
    });
  }
  return others.map((other) => other.id);
}
