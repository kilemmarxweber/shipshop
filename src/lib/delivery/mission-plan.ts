/**
 * Découpage d'un panier local en missions. On compare les regroupements
 * possibles de boutiques : le moins cher gagne, mais un regroupement qui
 * retarde trop le client par rapport à des courses séparées est écarté, et
 * deux missions ne partent jamais avec le même livreur.
 */
import { randomUUID } from "node:crypto";
import { proposeCouriers, type CourierProposal } from "@/lib/courier-match";
import { bestPartition, type GroupChoice } from "@/lib/delivery/mission-partition";
import { durationMatrix } from "@/lib/delivery/route";
import { HANDOVER_MIN } from "@/lib/delivery-eta";
import { prisma, withDbRetry } from "@/lib/prisma";
import {
  companyRates,
  haversineKm,
  quoteShipping,
  requote,
  ShippingUnavailableError,
  type ShippingQuote,
  type ShippingQuoteInput,
} from "@/lib/shipping";

export type PlannedStop = {
  shopId: string;
  name: string;
  lat: number;
  lng: number;
  quote: ShippingQuote;
  /** Part de cette boutique dans le prix de la mission, en centimes USD. */
  shippingUsdCents: number;
};

export type PlannedMission = {
  id: string;
  /** Dans l'ordre de passage. */
  stops: PlannedStop[];
  courier: CourierProposal | null;
  companyId: string | null;
  /** La boutique livre elle-même, à son tarif. */
  selfDelivery: boolean;
  distanceKm: number;
  etaMinutes: number;
  feeUsdCents: number;
};

/** Retard admis d'une course groupée sur des courses séparées, en minutes. */
export const maxDetourMinutes = () => {
  const value = Number(process.env.DELIVERY_MAX_DETOUR_MIN);
  return Number.isFinite(value) && value >= 0 && process.env.DELIVERY_MAX_DETOUR_MIN ? value : 30;
};

type Point = { lat: number; lng: number };
const kmBetween = (a: Point, b: Point) => haversineKm(a.lat, a.lng, b.lat, b.lng);
const pathKm = (points: Point[], dest: Point) =>
  points.reduce((sum, point, i) => sum + kmBetween(point, points[i + 1] ?? dest), 0);

function permutations<T>(items: T[]): T[][] {
  if (items.length < 2) return [items];
  return items.flatMap((head, i) =>
    permutations([...items.slice(0, i), ...items.slice(i + 1)]).map((rest) => [head, ...rest]),
  );
}

export type MissionRequest = Omit<ShippingQuoteInput, "shopId"> & {
  shopIds: string[];
  /** Poids connu des articles de chaque boutique (grammes). */
  weights?: Record<string, number>;
};

/**
 * Missions des boutiques de la ville du client. Les envois entre villes et les
 * villes non desservies ne sont pas concernés.
 */
export async function planMissions(input: MissionRequest): Promise<PlannedMission[]> {
  const { shopIds, weights = {}, ...to } = input;
  const unique = [...new Set(shopIds)];
  const quoted = (
    await Promise.all(
      unique.map(async (shopId) => {
        try {
          return [{ shopId, quote: await quoteShipping({ ...to, shopId }) }];
        } catch (error) {
          if (error instanceof ShippingUnavailableError) return [];
          throw error;
        }
      }),
    )
  ).flat();
  if (quoted.length === 0) return [];
  const names = new Map(
    (
      await withDbRetry(() =>
        prisma.shop.findMany({ where: { id: { in: quoted.map((row) => row.shopId) } }, select: { id: true, name: true } }),
      )
    ).map((shop) => [shop.id, shop.name]),
  );
  const shops = quoted.map(({ shopId, quote }) => ({
    shopId,
    quote,
    name: names.get(shopId) ?? "",
    lat: quote.shopLat,
    lng: quote.shopLng,
    weight: weights[shopId] ?? 0,
  }));
  type Shop = (typeof shops)[number];
  const dest = { lat: shops[0]!.quote.destLat, lng: shops[0]!.quote.destLng };
  const minutes = await durationMatrix([...shops, dest]);
  const toDest = shops.length;
  const direct = (i: number) => minutes[i]![toDest]! + HANDOVER_MIN;

  // Un livreur par course directe : celui qui est facturé aujourd'hui.
  const solo = await Promise.all(
    shops.map(async (shop) => {
      const { quote } = shop;
      return proposeCouriers({
        destLat: quote.destLat,
        destLng: quote.destLng,
        commune: quote.commune,
        remoteZone: quote.kind === "REMOTE",
        shopId: shop.shopId,
        zoneId: quote.zoneId,
        companyId: quote.deliveryCompanyId,
        shopOnly: quote.provider === "SHOP",
        limit: 10,
      });
    }),
  );
  const local = shops[0]!.quote;
  const rates = await companyRates(local.cityId);
  // Livreurs d'une tournée, classés depuis sa première boutique.
  const grouped = await Promise.all(
    shops.map(async (shop) => {
      const search = {
        destLat: dest.lat,
        destLng: dest.lng,
        commune: local.commune,
        zoneId: local.zoneId,
        remoteZone: local.kind === "REMOTE",
        shopId: shop.shopId,
        limit: 10,
      };
      const carriers = rates.length
        ? await proposeCouriers({ ...search, companyIds: rates.map((rate) => rate.companyId), limit: 100 })
        : [];
      const list = carriers.length ? carriers : await proposeCouriers(search);
      // La société annoncée pour cette boutique mène aussi sa tournée.
      const quoted = shop.quote.deliveryCompanyId;
      return [...list].sort(
        (a, b) => Number(b.courier.companyId === quoted) - Number(a.courier.companyId === quoted),
      );
    }),
  );

  const fits = (list: CourierProposal[], grams: number) =>
    list.filter((row) => !row.courier.maxWeightGrams || grams <= row.courier.maxWeightGrams);

  const cache = new Map<string, Evaluated | null>();
  type Evaluated = GroupChoice & {
    route: Shop[];
    distanceKm: number;
    list: CourierProposal[];
    otherRates?: Awaited<ReturnType<typeof companyRates>>;
  };
  const evaluate = (group: number[]): Evaluated | null => {
    const key = [...group].sort((a, b) => a - b).join(",");
    if (cache.has(key)) return cache.get(key)!;
    const members = group.map((i) => shops[i]!);
    const grams = members.reduce((sum, shop) => sum + shop.weight, 0);
    let result: Evaluated | null = null;
    if (group.length === 1) {
      const i = group[0]!;
      const list = fits(solo[i]!, grams);
      const shop = shops[i]!;
      // La société facturée peut être à court de livreurs : les autres, à leur tarif.
      const spare =
        shop.quote.provider === "COMPANY"
          ? rates
              .filter((rate) => rate.companyId !== shop.quote.deliveryCompanyId)
              .map((rate) => ({
                rate,
                proposals: fits(grouped[i]!, grams).filter((row) => row.courier.companyId === rate.companyId),
                feeUsdCents: requote(shop.quote, rate).shippingCents,
              }))
              .filter((row) => row.proposals.length)
              .sort((a, b) => a.feeUsdCents - b.feeUsdCents)
          : [];
      result = {
        route: [shop],
        distanceKm: shop.quote.distanceKm,
        durationMin: direct(i),
        delayMin: 0,
        feeUsdCents: shop.quote.shippingCents,
        couriers: list.map((row) => row.courier.id),
        others: spare.map((row) => ({ feeUsdCents: row.feeUsdCents, couriers: row.proposals.map((p) => p.courier.id) })),
        otherRates: spare.map((row) => row.rate),
        list: [...list, ...spare.flatMap((row) => row.proposals)],
      };
    } else if (members.every((shop) => shop.quote.provider !== "SHOP")) {
      const duration = (order: number[]) =>
        order.reduce((sum, i, at) => sum + minutes[i]![order[at + 1] ?? toDest]! + HANDOVER_MIN, 0);
      const orders =
        group.length <= 6
          ? permutations(group)
          : [[...group].sort((a, b) => minutes[b]![toDest]! - minutes[a]![toDest]!)];
      const order = orders.reduce((best, row) => (duration(row) < duration(best) ? row : best));
      const route = order.map((i) => shops[i]!);
      const list = fits(grouped[order[0]!]!, grams);
      const distanceKm = Math.max(0.5, pathKm(route, dest));
      const rate = rates.find((row) => row.companyId === list[0]?.courier.companyId) ?? null;
      const billedKm = Math.ceil(distanceKm);
      const first = route[0]!.quote;
      const price = rate
        ? rate.baseCents + billedKm * rate.ratePerKmCents
        : first.pricingMode === "PER_KM"
          ? first.baseCents + billedKm * first.ratePerKmCents
          : first.shippingCents;
      // Le prix est celui d'une société : ses livreurs seulement.
      const allowed = rate ? list.filter((row) => row.courier.companyId === rate.companyId) : list;
      result = {
        route,
        distanceKm: Math.round(distanceKm * 10) / 10,
        durationMin: duration(order),
        delayMin: duration(order) - Math.max(...group.map(direct)),
        // Jamais plus cher que des courses séparées.
        feeUsdCents: Math.min(price, route.reduce((sum, shop) => sum + shop.quote.shippingCents, 0)),
        couriers: allowed.map((row) => row.courier.id),
        list: allowed,
      };
    }
    cache.set(key, result);
    return result;
  };

  return bestPartition(shops.length, evaluate, maxDetourMinutes()).map(({ group, courier, feeUsdCents, other }) => {
    const choice = evaluate(group)!;
    const proposal = choice.list.find((row) => row.courier.id === courier) ?? null;
    const share = Math.floor(feeUsdCents / choice.route.length);
    const rest = feeUsdCents - share * choice.route.length;
    const single = choice.route.length === 1;
    const own = choice.route[0]!.quote;
    // Course prise par une autre société : son tarif.
    const quote = other === null ? own : requote(own, choice.otherRates![other]!);
    return {
      id: randomUUID(),
      courier: proposal,
      companyId: single ? (quote.deliveryCompanyId ?? null) : (proposal?.courier.companyId ?? null),
      selfDelivery: single && quote.provider === "SHOP",
      distanceKm: choice.distanceKm,
      etaMinutes: choice.durationMin,
      feeUsdCents,
      stops: choice.route.map((shop, i) => ({
        shopId: shop.shopId,
        name: shop.name,
        lat: shop.lat,
        lng: shop.lng,
        quote: single ? quote : shop.quote,
        shippingUsdCents: share + (i < rest ? 1 : 0),
      })),
    };
  });
}

/** Ce que l'achat d'une boutique doit reprendre de sa mission. */
export function missionOption(missions: PlannedMission[], shopId: string) {
  for (const mission of missions) {
    const stop = mission.stops.find((row) => row.shopId === shopId);
    if (!stop) continue;
    return {
      id: mission.id,
      quote: stop.quote,
      shippingUsdCents: stop.shippingUsdCents,
      companyId: mission.companyId,
      courier: mission.courier,
      cityId: stop.quote.cityId,
      stops: mission.stops.map(({ shopId: id, name, lat, lng }) => ({ shopId: id, name, lat, lng })),
      distanceKm: mission.distanceKm,
      etaMinutes: mission.etaMinutes,
    };
  }
  return undefined;
}

export type MissionOption = NonNullable<ReturnType<typeof missionOption>>;
