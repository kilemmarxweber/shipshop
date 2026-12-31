/**
 * Lots et péremption, garde des médicaments — tests purs.
 *   node --import tsx src/lib/lots/lots.test.ts
 */
import assert from "node:assert/strict";
import { medicineMatch } from "../health/medicine-guard";
import {
  daysLeft,
  dayKey,
  expiryLabel,
  dateLabel,
  fefoOrder,
  isExpired,
  lotInputSchema,
  lotSchemaMessage,
  lotState,
  planLotPicks,
  todayKey,
} from "./lots";

// Jour de Kinshasa (UTC+1) : 23 h 30 UTC le 31 est déjà le 1er.
assert.equal(todayKey(new Date("2027-03-31T22:59:00Z")), "2027-03-31");
assert.equal(todayKey(new Date("2027-03-31T23:30:00Z")), "2027-04-01");
assert.equal(dayKey(new Date("2027-03-31T00:00:00Z")), "2027-03-31");
assert.equal(dayKey("2027-03-31T00:00:00.000Z"), "2027-03-31");
assert.equal(dayKey(null), null);

// Le jour de la péremption, le lot se vend encore ; le lendemain, non.
assert.equal(isExpired("2027-03-31", "2027-03-31"), false);
assert.equal(isExpired("2027-03-31", "2027-04-01"), true);
assert.equal(isExpired(null, "2099-01-01"), false);
assert.equal(daysLeft("2027-04-30", "2027-04-01"), 29);
assert.equal(daysLeft(null), null);
assert.equal(lotState({ quantity: 5, expiresOn: "2027-04-20" }, "2027-04-01"), "soon");
assert.equal(lotState({ quantity: 5, expiresOn: "2027-12-31" }, "2027-04-01"), "ok");
assert.equal(lotState({ quantity: 0, expiresOn: "2027-12-31" }, "2027-04-01"), "empty");
assert.equal(lotState({ quantity: 5, expiresOn: "2027-03-01" }, "2027-04-01"), "expired");
assert.equal(expiryLabel("2027-03-31"), "03/2027");
assert.equal(dateLabel("2027-03-31"), "31/03/2027");

// FEFO : la date la plus proche d'abord, sans date à la fin, puis le plus ancien.
const lots = [
  { id: "sans-date", quantity: 10, expiresOn: null, createdAt: "2027-01-01" },
  { id: "dec", quantity: 4, expiresOn: "2027-12-31", createdAt: "2027-01-01" },
  { id: "juin-b", quantity: 2, expiresOn: "2027-06-30", createdAt: "2027-02-01" },
  { id: "juin-a", quantity: 3, expiresOn: "2027-06-30", createdAt: "2027-01-15" },
  { id: "perime", quantity: 9, expiresOn: "2027-03-01", createdAt: "2027-01-01" },
  { id: "vide", quantity: 0, expiresOn: "2027-05-01", createdAt: "2027-01-01" },
];
assert.deepEqual(
  fefoOrder(lots).map((lot) => lot.id),
  ["perime", "vide", "juin-a", "juin-b", "dec", "sans-date"],
);
const plan = planLotPicks(lots, 6, "2027-04-01");
assert.deepEqual(
  plan.picks.map(({ lot, quantity }) => [lot.id, quantity]),
  [
    ["juin-a", 3],
    ["juin-b", 2],
    ["dec", 1],
  ],
  "jamais un lot périmé ni vide",
);
assert.equal(plan.missing, 0);
const big = planLotPicks(lots, 25, "2027-04-01");
assert.equal(big.picks.reduce((sum, pick) => sum + pick.quantity, 0), 19);
assert.equal(big.missing, 6, "le reste vient du stock sans lot");

// Saisie d'un lot.
assert.equal(lotInputSchema.parse({ lotNumber: " L-24A ", quantity: 3 }).lotNumber, "L-24A");
assert.equal(lotInputSchema.parse({ lotNumber: "L1", quantity: 3 }).source, "RECEIPT");
for (const [input, message] of [
  [{ lotNumber: "", quantity: 1 }, "Numéro de lot : 1 à 40 caractères"],
  [{ lotNumber: "L1", quantity: 1, expiresOn: "31/03/2027" }, "Date de péremption au format AAAA-MM-JJ"],
  [{ lotNumber: "L1", quantity: 1, expiresOn: "2027-02-30" }, "Date de péremption impossible"],
  [{ lotNumber: "L1", quantity: 1.5 }, "Quantité : un nombre entier positif"],
] as const) {
  const parsed = lotInputSchema.safeParse(input);
  assert.equal(parsed.success, false, JSON.stringify(input));
  if (!parsed.success) assert.equal(lotSchemaMessage(parsed.error), message);
}

// Médicaments : refusés par leur nom ; la parapharmacie passe.
for (const text of [
  "Amoxicilline 500 mg boîte de 12",
  "PARACÉTAMOL 1000",
  "Coartem 80/480",
  "Antibiotiques pour enfants",
  "Vendu sur ordonnance",
  "Ibuprofène sirop",
]) {
  assert.ok(medicineMatch(text), text);
}
for (const text of [
  "Vitamine C 500 mg",
  "Crème solaire SPF 50",
  "Thermomètre digital",
  "Gel hydroalcoolique",
  "Pansements stériles",
  "Lait de toilette bébé",
  "Rangement à médicaments",
  "Sans ordonnance, livraison rapide",
]) {
  assert.equal(medicineMatch(text), null, text);
}
assert.equal(medicineMatch("Crème", "Contient de la codéine"), "codeine", "la description compte aussi");

console.log("ok - lots et médicaments");
