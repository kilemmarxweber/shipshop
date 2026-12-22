/**
 * Calcul des statistiques d'expéditions, sans base de données : il ne lit que
 * les expéditions qu'on lui donne (créées sur la période choisie).
 */
import { ACTOR_LABEL, SHIPMENT_EVENTS, type ShipmentActor, type ShipmentEventType } from "@/lib/shipments/rules";

const DAY = 24 * 3600_000;

/** Ce qui compte comme incident d'un envoi. */
export const INCIDENT_EVENTS = ["PROBLEM", "DELAYED", "DELIVERY_FAILED"] as const satisfies readonly ShipmentEventType[];

type Place = { id: string; name: string };

export type StatsShipment = {
  id: string;
  status: string;
  createdAt: Date;
  handedAt: Date | null;
  arrivedAt: Date | null;
  partnerReceivedAt: Date | null;
  receivedAt: Date | null;
  from: Place;
  to: Place & { province: string | null; country: string };
  partner: { id: string; name: string } | null;
  /** Devis payés et non rendus, du plus ancien au plus récent. */
  paid: { weightGrams: number; amountCents: number; customsCents: number; feesCents: number; currency: string }[];
  /** Incidents (voir INCIDENT_EVENTS). */
  incidents: { type: string; note: string | null; actorRole: string | null; createdAt: Date }[];
  /** Livraison à domicile payée, par commande encore ouverte. */
  finalDelivery: { cents: number; currency: string }[];
};

export type Count = { name: string; count: number };
export type Money = { currency: string; transport: number; customs: number; fees: number; finalDelivery: number };

const days = (from: Date, to: Date) => (to.getTime() - from.getTime()) / DAY;
const mean = (values: number[]) => (values.length ? values.reduce((sum, v) => sum + v, 0) / values.length : null);
const share = (part: number, whole: number) => (whole > 0 ? part / whole : null);

function countBy(rows: StatsShipment[], key: (row: StatsShipment) => string | null): Count[] {
  const counts = new Map<string, number>();
  for (const row of rows) {
    const name = key(row);
    if (name) counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return [...counts]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, "fr"));
}

export function summarize(rows: StatsShipment[]) {
  const shipped = rows.filter((row) => row.handedAt);
  // Envois partis et terminés : remis au client, ou annulés en route.
  const closed = shipped.filter((row) => row.status === "RECEIVED" || row.status === "CANCELLED");
  const received = closed.filter((row) => row.status === "RECEIVED");

  const money = new Map<string, Money>();
  const purse = (currency: string) => {
    const known = money.get(currency);
    if (known) return known;
    const fresh = { currency, transport: 0, customs: 0, fees: 0, finalDelivery: 0 };
    money.set(currency, fresh);
    return fresh;
  };
  let grams = 0;
  for (const row of rows) {
    // Le dernier devis payé contient le prix complet ; les précédents en sont des acomptes.
    const last = row.paid.at(-1);
    if (last) {
      grams += last.weightGrams;
      const sums = purse(last.currency);
      sums.transport += last.amountCents;
      sums.customs += last.customsCents;
      sums.fees += last.feesCents;
    }
    for (const delivery of row.finalDelivery) purse(delivery.currency).finalDelivery += delivery.cents;
  }

  const routes = new Map<string, { from: string; to: string; rows: StatsShipment[] }>();
  for (const row of rows) {
    const key = `${row.from.id}>${row.to.id}`;
    const route = routes.get(key) ?? { from: row.from.name, to: row.to.name, rows: [] };
    route.rows.push(row);
    routes.set(key, route);
  }

  const partners = new Map<string, { name: string; rows: StatsShipment[] }>();
  for (const row of rows) {
    if (!row.partner) continue;
    const entry = partners.get(row.partner.id) ?? { name: row.partner.name, rows: [] };
    entry.rows.push(row);
    partners.set(row.partner.id, entry);
  }

  return {
    shipments: rows.length,
    inTransit: rows.filter((row) => row.handedAt && !row.receivedAt && row.status !== "CANCELLED").length,
    kilograms: Math.round(grams / 100) / 10,
    money: [...money.values()].sort((a, b) => a.currency.localeCompare(b.currency)),
    success: { received: received.length, closed: closed.length, rate: share(received.length, closed.length) },
    incidents: {
      shipments: shipped.filter((row) => row.incidents.length > 0).length,
      shipped: shipped.length,
      rate: share(shipped.filter((row) => row.incidents.length > 0).length, shipped.length),
    },
    byCountry: countBy(rows, (row) => row.to.country),
    byProvince: countBy(rows, (row) => row.to.province),
    byCity: countBy(rows, (row) => row.to.name),
    routes: [...routes.values()]
      .map((route) => ({
        from: route.from,
        to: route.to,
        shipments: route.rows.length,
        /** Remise au transporteur → arrivée, en jours. */
        transitDays: mean(route.rows.flatMap((row) => (row.handedAt && row.arrivedAt ? [days(row.handedAt, row.arrivedAt)] : []))),
        /** Commande → réception par le client, en jours. */
        totalDays: mean(route.rows.flatMap((row) => (row.receivedAt ? [days(row.createdAt, row.receivedAt)] : []))),
      }))
      .sort((a, b) => b.shipments - a.shipments || a.from.localeCompare(b.from, "fr")),
    partners: [...partners.values()]
      .map((partner) => {
        const got = partner.rows.filter((row) => row.partnerReceivedAt);
        const handed = got.filter((row) => row.status === "RECEIVED");
        return {
          name: partner.name,
          expected: partner.rows.length,
          received: got.length,
          delivered: handed.length,
          failures: partner.rows.reduce(
            (sum, row) => sum + row.incidents.filter((incident) => incident.type === "DELIVERY_FAILED").length,
            0,
          ),
          /** Arrivée chez le partenaire → remise au client, en jours. */
          holdDays: mean(handed.map((row) => days(row.partnerReceivedAt!, row.receivedAt!))),
        };
      })
      .sort((a, b) => b.expected - a.expected || a.name.localeCompare(b.name, "fr")),
    recentIncidents: rows
      .flatMap((row) =>
        row.incidents.map((incident) => ({
          shipmentId: row.id,
          route: `${row.from.name} → ${row.to.name}`,
          label: SHIPMENT_EVENTS[incident.type as ShipmentEventType] ?? incident.type,
          note: incident.note,
          by: incident.actorRole ? (ACTOR_LABEL[incident.actorRole as ShipmentActor] ?? null) : null,
          at: incident.createdAt.toISOString(),
        })),
      )
      .sort((a, b) => b.at.localeCompare(a.at))
      .slice(0, 20),
  };
}
