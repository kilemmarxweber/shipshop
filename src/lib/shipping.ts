import type { DeliveryPricingMode } from "@/generated/prisma/client";
import { accountCountryIso } from "@/lib/age.server";
import { proposeCouriers } from "@/lib/courier-match";
import { resolveCity } from "@/lib/geo/cities";
import { CITY_MAX_REACH_KM, kmBetween } from "@/lib/geo/match";
import { geoSlug } from "@/lib/kinshasa-geo";
import { prisma, withDbRetry } from "@/lib/prisma";

export type ShippingQuoteInput = {
  shopId: string;
  /** Identifiant du référentiel ; à défaut, le nom de la ville. */
  cityId?: string | null;
  city?: string | null;
  commune?: string | null;
  lat?: number | null;
  lng?: number | null;
  busStopName?: string | null;
  /** Acheteur connu : la société qu'on lui a annoncée reste la sienne. */
  buyerId?: string | null;
  /** Affichage d'un prix : retient la société 15 min, le temps de payer. */
  holdPrice?: boolean;
};

export type ShippingQuote = {
  cityId: string;
  zoneId: string;
  commune: string;
  kind: "CENTER" | "REMOTE";
  pricingMode: DeliveryPricingMode;
  distanceKm: number;
  baseCents: number;
  ratePerKmCents: number;
  flatCents: number | null;
  shippingCents: number;
  busStopName?: string | null;
  /** Qui transporte : la boutique elle-même, une société de livraison, ou le tarif de zone Kwetu Shop. */
  provider?: "SHOP" | "COMPANY" | "PLATFORM";
  deliveryCompanyId?: string | null;
  shopLat: number;
  shopLng: number;
  destLat: number;
  destLng: number;
};

type BusStop = {
  name: string;
  lat?: number | null;
  lng?: number | null;
  cents: number;
};

function parseBusStops(raw: unknown): BusStop[] {
  if (!Array.isArray(raw)) return [];
  const out: BusStop[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const row = item as Record<string, unknown>;
    const name = String(row.name ?? "").trim();
    const cents = Number(row.cents);
    if (!name || !Number.isFinite(cents)) continue;
    out.push({
      name,
      lat: typeof row.lat === "number" ? row.lat : null,
      lng: typeof row.lng === "number" ? row.lng : null,
      cents: Math.max(0, Math.round(cents)),
    });
  }
  return out;
}

/** Haversine distance in km */
export function haversineKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
) {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

type RateFields = {
  pricingMode: DeliveryPricingMode;
  baseCents: number;
  ratePerKmCents: number;
  flatCents: number | null;
  busStops: unknown;
};

function applyShopOverride(
  zone: RateFields,
  override: {
    pricingMode: DeliveryPricingMode;
    baseCents: number;
    ratePerKmCents: number;
    flatCents: number | null;
  } | null,
): RateFields {
  if (!override) return zone;
  return {
    pricingMode: override.pricingMode,
    baseCents: override.baseCents,
    ratePerKmCents: override.ratePerKmCents,
    flatCents: override.flatCents,
    busStops: zone.busStops,
  };
}

function computeShippingCents(
  rate: RateFields,
  distanceKm: number,
  destLat: number,
  destLng: number,
  busStopName?: string | null,
): { shippingCents: number; busStopName: string | null } {
  const mode = rate.pricingMode;
  if (mode === "FLAT_ZONE" || mode === "COMMUNE") {
    const flat = rate.flatCents ?? rate.baseCents;
    return { shippingCents: Math.max(0, flat), busStopName: null };
  }

  if (mode === "BUS_STOP") {
    const stops = parseBusStops(rate.busStops);
    if (stops.length === 0) {
      const flat = rate.flatCents ?? rate.baseCents;
      return { shippingCents: Math.max(0, flat), busStopName: null };
    }
    const named = busStopName?.trim().toLowerCase();
    if (named) {
      const hit = stops.find((s) => s.name.toLowerCase() === named);
      if (hit) {
        return { shippingCents: hit.cents, busStopName: hit.name };
      }
    }
    // Arrêt le plus proche si coords connues, sinon premier
    let best = stops[0]!;
    let bestDist = Number.POSITIVE_INFINITY;
    for (const stop of stops) {
      if (stop.lat == null || stop.lng == null) continue;
      const d = haversineKm(destLat, destLng, stop.lat, stop.lng);
      if (d < bestDist) {
        bestDist = d;
        best = stop;
      }
    }
    return { shippingCents: best.cents, busStopName: best.name };
  }

  // PER_KM (défaut)
  const billedKm = Math.ceil(Math.max(0.5, distanceKm));
  return {
    shippingCents: rate.baseCents + billedKm * rate.ratePerKmCents,
    busStopName: null,
  };
}

export type ShippingUnavailableCode =
  | "UNKNOWN_CITY"
  | "SHOP_CITY_MISSING"
  | "NO_LOCAL_DELIVERY"
  | "INTERCITY"
  | "INTERNATIONAL";

/** Livraison impossible à cette adresse : `message` est destiné au client. */
export class ShippingUnavailableError extends Error {
  /** Même pays sans route : l'acheteur peut demander un transport sur devis. */
  canRequestQuote?: boolean;
  constructor(
    readonly code: ShippingUnavailableCode,
    message: string,
    /** Autre ville : trajet à chercher parmi les routes de transport. */
    readonly trip?: { fromCityId: string; toCityId: string },
  ) {
    super(message);
    this.name = "ShippingUnavailableError";
  }
}

/** Villes de départ et d'arrivée. Sans ville indiquée : position, puis ville de la boutique. */
async function deliveryCities(
  shop: { cityId: string | null; lat: number; lng: number; ownerUserId: string | null },
  input: ShippingQuoteInput,
) {
  const shopCity = shop.cityId
    ? await resolveCity({ cityId: shop.cityId })
    : await resolveCity({
        lat: shop.lat,
        lng: shop.lng,
        countryIso: shop.ownerUserId ? await accountCountryIso(shop.ownerUserId) : null,
      });
  if (!shopCity) {
    throw new ShippingUnavailableError(
      "SHOP_CITY_MISSING",
      "La boutique n'a pas encore indiqué sa ville. Choisis le retrait en boutique.",
    );
  }
  const named = Boolean(input.cityId || input.city?.trim());
  const found = await resolveCity({
    cityId: input.cityId,
    name: input.city,
    lat: input.lat,
    lng: input.lng,
    countryIso: shopCity.countryIso,
  });
  if (!found && named) {
    throw new ShippingUnavailableError(
      "UNKNOWN_CITY",
      `La livraison n'est pas encore disponible à ${input.city?.trim() || "cette ville"}.`,
    );
  }
  return { shopCity, destCity: found ?? shopCity };
}

type LatLng = { lat: number; lng: number };

/** Une position hors de la ville fausserait le prix au km : on l'ignore. */
function positionInCity(city: LatLng, input: { lat?: number | null; lng?: number | null }) {
  const gps = input.lat != null && input.lng != null ? { lat: input.lat, lng: input.lng } : null;
  return gps && kmBetween(gps, city) <= CITY_MAX_REACH_KM ? gps : null;
}

/** Commune absente ou inconnue : tarif du centre-ville, comme avant. */
function zoneForCommune<Z extends { commune: string; kind: string; centerLat: number; centerLng: number }>(
  zones: Z[],
  city: LatLng,
  raw: string | null | undefined,
) {
  const commune = geoSlug(raw ?? "");
  const centre = zones.filter((z) => z.kind === "CENTER");
  return (
    zones.find((z) => commune && geoSlug(z.commune) === commune) ??
    (centre.length > 0 ? centre : zones).reduce((best, z) =>
      kmBetween(city, { lat: z.centerLat, lng: z.centerLng }) <
      kmBetween(city, { lat: best.centerLat, lng: best.centerLng })
        ? z
        : best,
    )
  );
}

/**
 * Dernier trajet d'un colis venu d'une autre ville : du point de retrait au
 * client, au tarif de sa zone (les tarifs de la boutique, dans l'autre ville,
 * ne s'appliquent pas). Montant en centimes USD. Null : aucune zone ouverte.
 */
export async function quoteFromDepot(input: {
  city: LatLng & { id: string };
  depot: LatLng;
  commune?: string | null;
  lat?: number | null;
  lng?: number | null;
  /** Société qui fait le dernier trajet : son tarif s'applique. */
  companyId?: string | null;
}) {
  const zones = await withDbRetry(() =>
    prisma.deliveryZone.findMany({ where: { isActive: true, cityId: input.city.id } }),
  );
  if (zones.length === 0) return null;
  const zone = zoneForCommune(zones, input.city, input.commune);
  const at = positionInCity(input.city, input);
  const companyId = input.companyId;
  const own = companyId
    ? await withDbRetry(() =>
        prisma.companyDeliveryRate.findUnique({ where: { companyId_cityId: { companyId, cityId: input.city.id } } }),
      )
    : null;
  return quoteFromZone(input.depot, zone, own ? companyRateFields(own, zone) : zone, at?.lat, at?.lng);
}

export async function quoteShipping(
  input: ShippingQuoteInput,
): Promise<ShippingQuote> {
  const shop = await withDbRetry(() =>
    prisma.shop.findUnique({ where: { id: input.shopId } }),
  );
  if (!shop) throw new Error("Boutique introuvable");

  const { shopCity, destCity } = await deliveryCities(shop, input);
  const zones = await withDbRetry(() =>
    prisma.deliveryZone.findMany({ where: { isActive: true, cityId: destCity.id } }),
  );
  if (shopCity.id !== destCity.id) {
    throw shopCity.countryIso === destCity.countryIso
      ? new ShippingUnavailableError(
          "INTERCITY",
          `Cette boutique est à ${shopCity.name}. La livraison vers ${destCity.name} n'est pas encore disponible.`,
          { fromCityId: shopCity.id, toCityId: destCity.id },
        )
      : new ShippingUnavailableError(
          "INTERNATIONAL",
          `Cette boutique est à ${shopCity.name} (${shopCity.country.name}). L'envoi vers ${destCity.name} (${destCity.country.name}) n'est pas encore ouvert.`,
          { fromCityId: shopCity.id, toCityId: destCity.id },
        );
  }
  if (zones.length === 0) {
    throw new ShippingUnavailableError(
      "NO_LOCAL_DELIVERY",
      `La livraison n'est pas encore disponible à ${destCity.name}. Choisis le retrait en boutique.`,
    );
  }

  const at = positionInCity(destCity, input);
  const zone = zoneForCommune(zones, destCity, input.commune);

  // Le tarif de la boutique ne vaut que si ses propres livreurs font la course.
  if (!(await shopDeliversItself(input.shopId, destCity.id))) {
    const company = await chooseCompanyRate({
      cityId: destCity.id,
      shopId: input.shopId,
      buyerId: input.buyerId,
      holdPrice: input.holdPrice,
      zoneId: zone.id,
      commune: zone.commune,
      destLat: at?.lat ?? zone.centerLat,
      destLng: at?.lng ?? zone.centerLng,
      remoteZone: zone.kind === "REMOTE",
    });
    const quote = await quoteFromZone(shop, zone, company ? companyRateFields(company, zone) : zone, at?.lat, at?.lng, input.busStopName);
    return company
      ? { ...quote, provider: "COMPANY", deliveryCompanyId: company.companyId }
      : { ...quote, provider: "PLATFORM", deliveryCompanyId: null };
  }

  const overrides = await withDbRetry(() =>
    prisma.shopDeliveryRate.findMany({
      where: {
        shopId: input.shopId,
        OR: [{ zoneId: zone.id }, { zoneId: null }],
      },
    }),
  );
  const zoneOverride = overrides.find((r) => r.zoneId === zone.id) ?? null;
  const shopDefault = overrides.find((r) => r.zoneId == null) ?? null;
  const rate = applyShopOverride(zone, zoneOverride ?? shopDefault);

  const quote = await quoteFromZone(shop, zone, rate, at?.lat, at?.lng, input.busStopName);
  return { ...quote, provider: "SHOP", deliveryCompanyId: null };
}

/** Livreur en service qui couvre la ville (sans zone déclarée : partout). */
function availableInCity(cityId: string) {
  return {
    isAvailable: true,
    archivedAt: null,
    OR: [
      { zoneId: null, zones: { none: {} } },
      { zone: { cityId } },
      { zones: { some: { zone: { cityId } } } },
    ],
  };
}

/** La boutique livre elle-même : elle a un livreur à elle, disponible dans la ville. */
export async function shopDeliversItself(shopId: string, cityId: string) {
  const count = await withDbRetry(() =>
    prisma.courier.count({ where: { shopId, companyId: null, ...availableInCity(cityId) } }),
  );
  return count > 0;
}

type CompanyRate = { companyId: string; baseCents: number; ratePerKmCents: number };

/**
 * Kwetu Shop choisit la société : celle du livreur dont c'est le tour, parmi les
 * sociétés qui ont un tarif dans la ville. Ex aequo : la moins chère. Son tarif
 * est celui que le client paie, et la société annoncée ne change pas entre
 * l'affichage et le paiement.
 */
async function chooseCompanyRate(input: {
  cityId: string;
  shopId: string;
  buyerId?: string | null;
  holdPrice?: boolean;
  zoneId: string;
  commune: string;
  destLat: number;
  destLng: number;
  remoteZone: boolean;
}): Promise<CompanyRate | null> {
  const rates = await companyRates(input.cityId);
  if (rates.length === 0) return null;
  const couriers = await proposeCouriers({
    destLat: input.destLat,
    destLng: input.destLng,
    commune: input.commune,
    zoneId: input.zoneId,
    remoteZone: input.remoteZone,
    shopId: input.shopId,
    companyIds: rates.map((rate) => rate.companyId),
    limit: 100,
  });
  const best = couriers[0];
  if (!best) return null;
  const key = input.buyerId
    ? { buyerId: input.buyerId, shopId: input.shopId, cityId: input.cityId }
    : null;
  if (key) {
    const held = await withDbRetry(() =>
      prisma.deliveryQuoteHold.findUnique({ where: { buyerId_shopId_cityId: key } }),
    );
    // Encore valable tant que la société a un livreur à proposer.
    if (held && held.expiresAt > new Date() && couriers.some((row) => row.courier.companyId === held.companyId)) {
      const rate = rates.find((row) => row.companyId === held.companyId);
      if (rate) return rate;
    }
  }
  const tied = new Set(couriers.filter((row) => row.sameTurn).map((row) => row.courier.companyId));
  const price = (rate: CompanyRate) => rate.baseCents + rate.ratePerKmCents * 5;
  const chosen = rates.filter((rate) => tied.has(rate.companyId)).sort((a, b) => price(a) - price(b))[0] ?? null;
  if (key && chosen && input.holdPrice) {
    const data = { companyId: chosen.companyId, expiresAt: new Date(Date.now() + QUOTE_HOLD_MS) };
    await withDbRetry(() =>
      prisma.deliveryQuoteHold.upsert({
        where: { buyerId_shopId_cityId: key },
        create: { ...key, ...data },
        update: data,
      }),
    );
  }
  return chosen;
}

const QUOTE_HOLD_MS = 15 * 60_000;

/** Grilles des sociétés en activité dans la ville. */
export function companyRates(cityId: string) {
  return withDbRetry(() =>
    prisma.companyDeliveryRate.findMany({
      where: { cityId, company: { isActive: true, endedAt: null, suspendedAt: null } },
      select: { companyId: true, baseCents: true, ratePerKmCents: true },
      orderBy: { companyId: "asc" },
    }),
  );
}

/** Le même trajet au tarif d'une autre société. */
export function requote(quote: ShippingQuote, rate: CompanyRate): ShippingQuote {
  const distanceKm = Math.max(0.5, haversineKm(quote.shopLat, quote.shopLng, quote.destLat, quote.destLng));
  const { shippingCents } = computeShippingCents(
    companyRateFields(rate, { busStops: null }),
    distanceKm,
    quote.destLat,
    quote.destLng,
  );
  return {
    ...quote,
    provider: "COMPANY",
    deliveryCompanyId: rate.companyId,
    pricingMode: "PER_KM",
    baseCents: rate.baseCents,
    ratePerKmCents: rate.ratePerKmCents,
    flatCents: null,
    shippingCents,
  };
}

function companyRateFields(rate: CompanyRate, zone: { busStops: unknown }): RateFields {
  return {
    pricingMode: "PER_KM",
    baseCents: rate.baseCents,
    ratePerKmCents: rate.ratePerKmCents,
    flatCents: null,
    busStops: zone.busStops,
  };
}

async function quoteFromZone(
  shop: { lat: number; lng: number },
  zone: {
    id: string;
    cityId: string;
    commune: string;
    kind: "CENTER" | "REMOTE";
    centerLat: number;
    centerLng: number;
  },
  rate: RateFields,
  lat?: number | null,
  lng?: number | null,
  busStopName?: string | null,
): Promise<ShippingQuote> {
  const destLat = lat ?? zone.centerLat;
  const destLng = lng ?? zone.centerLng;
  const distanceKm = Math.max(
    0.5,
    haversineKm(shop.lat, shop.lng, destLat, destLng),
  );
  const { shippingCents, busStopName: matchedStop } = computeShippingCents(
    rate,
    distanceKm,
    destLat,
    destLng,
    busStopName,
  );

  return {
    cityId: zone.cityId,
    zoneId: zone.id,
    commune: zone.commune,
    kind: zone.kind,
    pricingMode: rate.pricingMode,
    distanceKm: Math.round(distanceKm * 10) / 10,
    baseCents: rate.baseCents,
    ratePerKmCents: rate.ratePerKmCents,
    flatCents: rate.flatCents,
    shippingCents,
    busStopName: matchedStop,
    shopLat: shop.lat,
    shopLng: shop.lng,
    destLat,
    destLng,
  };
}

export function generatePickupCode() {
  const part = Math.random().toString(36).slice(2, 8).toUpperCase();
  return `CS-${part}`;
}
