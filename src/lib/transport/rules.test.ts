import assert from "node:assert/strict";
import {
  billableGrams,
  cargoCost,
  classifyDelivery,
  delayText,
  isRateValid,
  periodsOverlap,
  transportOptions,
  type RateTerms,
} from "./rules";

const kin = { id: "CD-KINSHASA", countryIso: "CD" };
const lub = { id: "CD-LUBUMBASHI", countryIso: "CD" };
const bzv = { id: "CG-BRAZZAVILLE", countryIso: "CG" };
assert.equal(classifyDelivery(kin, kin), "LOCAL");
assert.equal(classifyDelivery(kin, lub), "INTERCITY");
assert.equal(classifyDelivery(kin, lub, "INTERCITY"), "INTERCITY");
assert.equal(classifyDelivery(kin, lub, "REGIONAL"), "REGIONAL");
// Un changement de pays l'emporte toujours, quoi que dise la route.
assert.equal(classifyDelivery(kin, bzv), "INTERNATIONAL");
assert.equal(classifyDelivery(kin, bzv, "REGIONAL"), "INTERNATIONAL");

const rate = (over: Partial<RateTerms> = {}): RateTerms => ({
  mode: "PLANE",
  pricePerKgCents: 200,
  minCents: 0,
  volumetricDivisor: null,
  validFrom: null,
  validTo: null,
  isActive: true,
  ...over,
});
const cents = (kg: number, over?: Partial<RateTerms>) => cargoCost([{ weightGrams: kg * 1000 }], rate(over))?.amountCents;

// Exemples du cahier des charges : avion 2 USD/kg, bus 1,50 USD/kg.
for (const [kg, plane, bus] of [[5, 1000, 750], [10, 2000, 1500], [20, 4000, 3000]]) {
  assert.equal(cents(kg!), plane);
  assert.equal(cents(kg!, { mode: "BUS", pricePerKgCents: 150 }), bus);
}
assert.equal(cents(0.333), 67);
assert.equal(cents(1, { minCents: 500 }), 500);
assert.equal(cents(3, { minCents: 500 }), 600);
assert.equal(cents(5, { pricePerKgCents: null }), undefined);

// Poids volumétrique : 60 × 40 × 50 cm / 6000 = 20 kg.
const box = { weightGrams: 8_000, lengthCm: 60, widthCm: 40, heightCm: 50 };
assert.equal(billableGrams([box], 6000), 20_000);
assert.equal(billableGrams([box], null), 8_000);
assert.equal(billableGrams([{ ...box, weightGrams: 25_000 }], 6000), 25_000);
assert.equal(billableGrams([{ ...box, heightCm: null }], 6000), 8_000);
// Plusieurs colis : on compare les totaux de l'envoi (28 kg réels, 20 kg de volume).
assert.equal(billableGrams([box, { weightGrams: 20_000 }], 6000), 28_000);

const day = "2026-12-19";
assert.ok(isRateValid(rate(), day));
assert.ok(isRateValid(rate({ validFrom: day, validTo: day }), day));
assert.ok(!isRateValid(rate({ validTo: "2026-12-18" }), day));
assert.ok(!isRateValid(rate({ validFrom: "2026-12-20" }), day));
assert.ok(!isRateValid(rate({ isActive: false }), day));

const p = (validFrom: string | null, validTo: string | null) => ({ validFrom, validTo });
assert.ok(periodsOverlap(p(null, null), p("2027-01-01", null)));
assert.ok(periodsOverlap(p(null, "2027-01-01"), p("2027-01-01", null)));
assert.ok(!periodsOverlap(p(null, "2026-12-31"), p("2027-01-01", null)));
assert.ok(!periodsOverlap(p("2027-01-01", null), p(null, "2026-12-31")));

const all = [
  rate({ mode: "BUS", pricePerKgCents: 150 }),
  rate({ mode: "PLANE", pricePerKgCents: null }),
  rate({ mode: "PLANE", pricePerKgCents: 250 }),
  rate({ mode: "PLANE", pricePerKgCents: 200 }),
  rate({ mode: "VEHICLE", pricePerKgCents: 100 }),
  rate({ mode: "BUS", pricePerKgCents: 10, validTo: "2026-01-01" }),
];
const shown = (kind: Parameters<typeof transportOptions>[0], parcel: Parameters<typeof transportOptions>[3]) =>
  transportOptions(kind, all, day, parcel).map((o) => `${o.rate.mode}:${o.rate.pricePerKgCents}:${o.cost?.amountCents ?? "-"}`);
assert.deepEqual(shown("INTERCITY", [{ weightGrams: 2_000 }]), ["PLANE:200:400", "PLANE:250:500", "PLANE:null:-", "BUS:150:300", "VEHICLE:100:200"]);
assert.deepEqual(shown("REGIONAL", null), ["VEHICLE:100:-", "BUS:150:-", "PLANE:200:-", "PLANE:250:-", "PLANE:null:-"]);

assert.equal(delayText(null, null), null);
assert.equal(delayText(0, 0), "le jour même");
assert.equal(delayText(null, 1), "1 jour");
assert.equal(delayText(1, 3), "1 à 3 jours");
console.log("transport rules: ok");
