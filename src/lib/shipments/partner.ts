/**
 * Partenaire de destination : choix, prix de la livraison à domicile et
 * livreurs possibles. Lecture seulement ; les actions sont dans `last-mile.ts`.
 */
import { proposeCouriers } from "@/lib/courier-match";
import { fromUsdCents, parseCurrency, shopFxRates, type AppCurrency } from "@/lib/money";
import { prisma, withDbRetry } from "@/lib/prisma";
import type { Tx } from "@/lib/shipments/money";
import { OPEN_PARTNER } from "@/lib/shipments/open-partner";
import { PARTNER_STATUSES } from "@/lib/shipments/rules";
import { quoteFromDepot } from "@/lib/shipping";

/**
 * Partenaire d'une ville, ou null : on n'en invente jamais un. Plusieurs : celui
 * qui a le moins de colis en attente, puis le plus ancien.
 */
export async function pickPartner(tx: Tx, cityId: string) {
  const partners = await tx.destinationPartner.findMany({
    where: { cityId, ...OPEN_PARTNER },
    orderBy: { createdAt: "asc" },
    select: {
      id: true,
      company: { select: { legalName: true } },
      _count: { select: { shipments: { where: { status: { in: [...PARTNER_STATUSES] } } } } },
    },
  });
  return partners.reduce<(typeof partners)[number] | null>(
    (best, partner) => (best && best._count.shipments <= partner._count.shipments ? best : partner),
    null,
  );
}

/** Ce qu'il faut savoir du colis pour sa livraison à domicile. */
export type LastMile = {
  city: { id: string; name: string; lat: number; lng: number };
  partner: { companyId: string; lat: number | null; lng: number | null; open: boolean } | null;
  shop: { fxCdfPerUsd: number | null; fxKwPerUsd: number | null };
  order: {
    deliveryCommune: string | null;
    deliveryAddress: string | null;
    deliveryLat: number | null;
    deliveryLng: number | null;
    currency: string;
  } | null;
};

/** Point de départ du livreur : le partenaire, sinon le centre de la ville. */
export const depotOf = (
  city: { lat: number; lng: number },
  partner: { lat: number | null; lng: number | null },
) => (partner.lat != null && partner.lng != null ? { lat: partner.lat, lng: partner.lng } : { lat: city.lat, lng: city.lng });

async function zoneQuote({ city, partner, order }: LastMile) {
  if (!partner || !order) return null;
  return quoteFromDepot({
    city,
    depot: depotOf(city, partner),
    commune: order.deliveryCommune,
    lat: order.deliveryLat,
    lng: order.deliveryLng,
    companyId: partner.companyId,
  });
}

export type DeliveryOffer = {
  cents: number;
  currency: AppCurrency;
  commune: string;
  zoneId: string;
  distanceKm: number;
};

/**
 * Prix de la livraison à domicile, dans la devise de la commande. Null si elle
 * n'est pas possible : pas de zone ouverte, ou partenaire sans livreur.
 */
export async function deliveryOffer(mile: LastMile): Promise<DeliveryOffer | null> {
  if (!mile.partner?.open || !mile.order) return null;
  const { companyId } = mile.partner;
  const [quote, couriers] = await Promise.all([
    zoneQuote(mile),
    withDbRetry(() => prisma.courier.count({ where: { companyId, archivedAt: null } })),
  ]);
  if (!quote || couriers === 0) return null;
  const currency = parseCurrency(mile.order.currency);
  const cents = Math.round(fromUsdCents(quote.shippingCents, currency, shopFxRates(mile.shop)));
  if (cents <= 0) return null;
  return { cents, currency, commune: quote.commune, zoneId: quote.zoneId, distanceKm: quote.distanceKm };
}

/** Livreurs du partenaire, disponibles dans la ville ; le plus adapté d'abord. */
export async function courierChoices(mile: LastMile) {
  const quote = await zoneQuote(mile);
  if (!quote || !mile.partner) return [];
  const list = await proposeCouriers({
    destLat: quote.destLat,
    destLng: quote.destLng,
    commune: quote.commune,
    remoteZone: quote.kind === "REMOTE",
    zoneId: quote.zoneId,
    depot: { companyId: mile.partner.companyId, cityId: mile.city.id, ...depotOf(mile.city, mile.partner) },
    limit: 30,
  });
  return list.map(({ courier, activeOrders, eta }) => ({
    id: courier.id,
    name: courier.name,
    phone: courier.phone,
    activeOrders,
    distanceKm: eta.distanceKm,
    etaMinutes: eta.etaMinutes,
    etaAt: eta.etaAt,
  }));
}
export type CourierChoice = Awaited<ReturnType<typeof courierChoices>>[number];

/** Partenaires que l'équipe peut désigner dans une ville. */
export function cityPartners(cityId: string) {
  return withDbRetry(() =>
    prisma.destinationPartner.findMany({
      where: { cityId, ...OPEN_PARTNER },
      orderBy: { createdAt: "asc" },
      select: { id: true, address: true, company: { select: { legalName: true } } },
    }),
  ).then((rows) => rows.map((row) => ({ id: row.id, name: row.company.legalName, address: row.address })));
}
