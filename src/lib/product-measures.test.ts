import assert from "node:assert/strict";
import {
  estimateWeight,
  formatEstimate,
  formatMeasures,
  kgText,
  measuresError,
  parseKg,
  pickMeasures,
  sanitizeKg,
} from "./product-measures";

assert.equal(sanitizeKg("1.5 kg"), "1,5");
assert.equal(sanitizeKg("1,2345"), "1,234");
assert.equal(sanitizeKg("1,2,3"), "1,23");
assert.equal(sanitizeKg("-3"), "3");
assert.equal(parseKg(""), null);
assert.equal(parseKg("1,5"), 1500);
assert.equal(parseKg("0.29"), 290);
assert.equal(parseKg(",5"), 500);
assert.ok(Number.isNaN(parseKg(",")));
for (const grams of [1, 290, 1001, 1500, 10_000_000]) assert.equal(parseKg(kgText(grams)), grams);

assert.equal(measuresError({}), null);
assert.equal(measuresError({ weightGrams: null, lengthCm: null }), null);
assert.equal(measuresError({ weightGrams: 1500, lengthCm: 30, widthCm: 20, heightCm: 10 }), null);
for (const weightGrams of [0, -1, Number.NaN, 1.5, 10_000_001]) assert.match(measuresError({ weightGrams })!, /Poids/);
assert.match(measuresError({ lengthCm: 30 })!, /incomplètes/);
assert.match(measuresError({ lengthCm: 30, widthCm: 0, heightCm: 10 })!, /invalides/);

// Ancienne app, ou poids jamais chargé : rien n'est envoyé, donc rien n'est effacé.
assert.equal(JSON.stringify(pickMeasures({})), "{}");
assert.equal(JSON.stringify(pickMeasures({ weightGrams: null })), '{"weightGrams":null}');

assert.equal(formatMeasures({}), null);
assert.equal(formatMeasures({ weightGrams: 850 }), "850 g");
assert.equal(formatMeasures({ weightGrams: 1500, lengthCm: 30, widthCm: 20, heightCm: 10 }), "1,5 kg · 30 × 20 × 10 cm");

const partial = estimateWeight([
  { weightGrams: 1500, quantity: 2 },
  { weightGrams: null, quantity: 4 },
]);
assert.deepEqual(partial, { grams: 3000, missing: 1 });
assert.equal(formatEstimate(partial), "3 kg (1 article sans poids)");
assert.equal(formatEstimate(estimateWeight([{ quantity: 1 }])), null);
assert.equal(formatEstimate(null), null);
console.log("product-measures: ok");
