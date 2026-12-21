/**
 * Statistiques des expéditions entre villes et pays, pour l'équipe : colis par
 * lieu, poids, argent encaissé, délais par route, réussite, incidents,
 * partenaires, et trajets demandés sans route ouverte.
 *
 * Le calcul est dans `stats-rules.ts` ; ici, les requêtes.
 */
import { prisma, withDbRetry } from "@/lib/prisma";
import { INCIDENT_EVENTS, summarize } from "@/lib/shipments/stats-rules";

export type { Count, Money, StatsShipment } from "@/lib/shipments/stats-rules";

const DAY = 24 * 3600_000;

export type ShipmentStats = ReturnType<typeof summarize> & {
  days: number;
  uncovered: { from: string; to: string; requests: number; lastAt: string }[];
};

/** Période en jours, parmi celles proposées à l'écran. */
export const STATS_PERIODS = [7, 30, 90, 365] as const;

const cityName = { select: { id: true, name: true, country: { select: { name: true } } } } as const;

export async function loadShipmentStats(period: number, now = new Date()): Promise<ShipmentStats> {
  const since = new Date(now.getTime() - period * DAY);
  const [rows, demands] = await withDbRetry(() =>
    Promise.all([
      prisma.shipment.findMany({
        where: { createdAt: { gte: since } },
        select: {
          id: true,
          status: true,
          kind: true,
          createdAt: true,
          handedAt: true,
          arrivedAt: true,
          partnerReceivedAt: true,
          receivedAt: true,
          fromCity: cityName,
          toCity: { select: { ...cityName.select, province: { select: { name: true } } } },
          partner: { select: { id: true, company: { select: { legalName: true } } } },
          quotes: {
            where: { status: "ACCEPTED" },
            orderBy: { createdAt: "asc" },
            select: { weightGrams: true, amountCents: true, customsCents: true, feesCents: true, currency: true },
          },
          events: {
            where: { type: { in: [...INCIDENT_EVENTS] } },
            select: { type: true, note: true, actorRole: true, createdAt: true },
          },
          handover: {
            select: {
              orders: {
                where: { status: { notIn: ["CANCELLED", "REFUNDED"] }, shippingCents: { gt: 0 } },
                select: { shippingCents: true, product: { select: { currency: true } } },
              },
            },
          },
        },
      }),
      prisma.uncoveredRoute.findMany({
        orderBy: [{ requests: "desc" }, { lastAt: "desc" }],
        take: 60,
        select: {
          fromCityId: true,
          toCityId: true,
          requests: true,
          lastAt: true,
          fromCity: cityName,
          toCity: cityName,
        },
      }),
    ]),
  );
  // Une route ouverte depuis : le trajet n'est plus à couvrir.
  const opened = demands.length
    ? await withDbRetry(() =>
        prisma.transportRoute.findMany({
          where: {
            isActive: true,
            rates: { some: { isActive: true } },
            OR: demands.map(({ fromCityId, toCityId }) => ({ fromCityId, toCityId })),
          },
          select: { fromCityId: true, toCityId: true },
        }),
      )
    : [];
  const isOpen = new Set(opened.map((route) => `${route.fromCityId}>${route.toCityId}`));
  const place = (city: { name: string; country: { name: string } }, abroad: boolean) =>
    abroad ? `${city.name} (${city.country.name})` : city.name;

  const summary = summarize(
    rows.map((row) => {
      const abroad = row.kind === "INTERNATIONAL";
      return {
        id: row.id,
        status: row.status,
        createdAt: row.createdAt,
        handedAt: row.handedAt,
        arrivedAt: row.arrivedAt,
        partnerReceivedAt: row.partnerReceivedAt,
        receivedAt: row.receivedAt,
        from: { id: row.fromCity.id, name: place(row.fromCity, abroad) },
        to: {
          id: row.toCity.id,
          name: place(row.toCity, abroad),
          province: row.toCity.province?.name ?? null,
          country: row.toCity.country.name,
        },
        partner: row.partner && { id: row.partner.id, name: row.partner.company.legalName },
        paid: row.quotes,
        incidents: row.events,
        finalDelivery: row.handover.orders.map((order) => ({ cents: order.shippingCents, currency: order.product.currency })),
      };
    }),
  );
  return {
    ...summary,
    days: period,
    uncovered: demands
      .filter((demand) => !isOpen.has(`${demand.fromCityId}>${demand.toCityId}`))
      .slice(0, 20)
      .map((demand) => {
        const abroad = demand.fromCity.country.name !== demand.toCity.country.name;
        return {
          from: place(demand.fromCity, abroad),
          to: place(demand.toCity, abroad),
          requests: demand.requests,
          lastAt: demand.lastAt.toISOString(),
        };
      }),
  };
}
