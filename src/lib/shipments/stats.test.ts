import assert from "node:assert/strict";
import { summarize, type StatsShipment } from "./stats-rules";

const day = (n: number) => new Date(Date.UTC(2026, 11, 1 + n));
const kin = { id: "CD-KINSHASA", name: "Kinshasa" };
const lubumbashi = { id: "CD-LUBUMBASHI", name: "Lubumbashi", province: "Haut-Katanga", country: "RD Congo" };
const brazzaville = { id: "CG-BRAZZAVILLE", name: "Brazzaville (Congo-Brazzaville)", province: null, country: "Congo-Brazzaville" };
const partner = { id: "p1", name: "Partenaire Lubumbashi" };

const base: StatsShipment = {
  id: "s",
  status: "TO_WEIGH",
  createdAt: day(0),
  handedAt: null,
  arrivedAt: null,
  partnerReceivedAt: null,
  receivedAt: null,
  from: kin,
  to: lubumbashi,
  partner: null,
  paid: [],
  incidents: [],
  finalDelivery: [],
};
const quote = (grams: number, amount: number, customs = 0, fees = 0, currency = "USD") => ({
  weightGrams: grams,
  amountCents: amount,
  customsCents: customs,
  feesCents: fees,
  currency,
});

const rows: StatsShipment[] = [
  // Reçu via le partenaire : 2 jours de transport, 1 jour chez lui, complément accepté.
  {
    ...base,
    id: "a",
    status: "RECEIVED",
    handedAt: day(1),
    arrivedAt: day(3),
    partnerReceivedAt: day(3),
    receivedAt: day(4),
    partner,
    paid: [quote(2000, 300), quote(2500, 375)],
    finalDelivery: [{ cents: 200, currency: "USD" }],
  },
  // Même route : un échec de livraison, puis reçu.
  {
    ...base,
    id: "b",
    status: "RECEIVED",
    handedAt: day(2),
    arrivedAt: day(6),
    partnerReceivedAt: day(6),
    receivedAt: day(8),
    partner,
    paid: [quote(1000, 150)],
    incidents: [{ type: "DELIVERY_FAILED", note: "Client absent", actorRole: "COURIER", createdAt: day(7) }],
  },
  // International, payé avec douane et frais, encore en route, retard signalé.
  {
    ...base,
    id: "c",
    status: "IN_TRANSIT",
    to: brazzaville,
    handedAt: day(5),
    paid: [quote(3000, 4000, 1000, 500)],
    incidents: [{ type: "DELAYED", note: null, actorRole: "SHOP", createdAt: day(9) }],
  },
  // Annulé en route.
  { ...base, id: "d", status: "CANCELLED", handedAt: day(1), paid: [quote(500, 100, 0, 0, "CDF")] },
  // Pas encore pesé.
  { ...base, id: "e" },
];

const stats = summarize(rows);

assert.equal(stats.shipments, 5);
assert.equal(stats.inTransit, 1, "seul « c » est parti et pas encore reçu");
// Poids du dernier devis payé de chaque envoi : 2,5 + 1 + 3 + 0,5 kg.
assert.equal(stats.kilograms, 7);
assert.deepEqual(stats.money, [
  { currency: "CDF", transport: 100, customs: 0, fees: 0, finalDelivery: 0 },
  // Le complément ne compte pas deux fois : 375 (dernier devis) + 150 + 4000.
  { currency: "USD", transport: 4525, customs: 1000, fees: 500, finalDelivery: 200 },
]);
assert.deepEqual(stats.success, { received: 2, closed: 3, rate: 2 / 3 });
assert.deepEqual(stats.incidents, { shipments: 2, shipped: 4, rate: 0.5 });
assert.deepEqual(stats.byCountry, [
  { name: "RD Congo", count: 4 },
  { name: "Congo-Brazzaville", count: 1 },
]);
assert.deepEqual(stats.byProvince, [{ name: "Haut-Katanga", count: 4 }], "sans province : pas de ligne");
assert.equal(stats.byCity[0]!.name, "Lubumbashi");

const route = stats.routes[0]!;
assert.equal(route.to, "Lubumbashi");
assert.equal(route.shipments, 4);
assert.equal(route.transitDays, 3, "(2 + 4) / 2 jours");
assert.equal(route.totalDays, 6, "(4 + 8) / 2 jours");
assert.equal(stats.routes[1]!.transitDays, null, "pas encore arrivé : pas de délai");

assert.deepEqual(stats.partners, [
  { name: "Partenaire Lubumbashi", expected: 2, received: 2, delivered: 2, failures: 1, holdDays: 1.5 },
]);

assert.deepEqual(
  stats.recentIncidents.map((incident) => [incident.shipmentId, incident.label, incident.by]),
  [
    ["c", "Retard signalé", "boutique"],
    ["b", "Échec de la livraison", "livreur"],
  ],
);

const none = summarize([]);
assert.equal(none.success.rate, null, "rien de terminé : pas de taux");
assert.equal(none.incidents.rate, null);
assert.deepEqual(none.money, []);

console.log("shipment stats: ok");
