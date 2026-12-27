import assert from "node:assert/strict";
import { DEFAULT_FEE_SETTINGS, feeRatesOn, orderRateDate } from "@/lib/platform-fee-math";

const day = (n: number) => new Date(Date.UTC(2027, 0, n));
// 5 % puis 8 % le 10, puis 6 % le 20 ; livraison 10 % puis 12 % le 15.
const current = { ...DEFAULT_FEE_SETTINGS, saleFeeBpsDefault: 600, shippingFeeBps: 1200 };
const changes = [
  { at: day(20), before: { saleFeeBpsDefault: 800 } },
  { at: day(10), before: { saleFeeBpsDefault: 500 } },
  { at: day(15), before: { shippingFeeBps: 1000 } },
];
const on = (n: number) => {
  const { saleFeeBpsDefault, shippingFeeBps } = feeRatesOn(day(n), current, changes);
  return [saleFeeBpsDefault, shippingFeeBps];
};
assert.deepEqual(on(1), [500, 1000]);
assert.deepEqual(on(12), [800, 1000]);
assert.deepEqual(on(16), [800, 1200]);
assert.deepEqual(on(25), [600, 1200]);
// À l'instant du changement : le nouveau taux.
assert.deepEqual(on(10), [800, 1000]);
// Aucun changement connu : les réglages du moment.
assert.equal(feeRatesOn(day(1), current, []), current);

assert.deepEqual(orderRateDate({ createdAt: day(5), paidAt: day(6) }), day(5));
assert.deepEqual(orderRateDate({ createdAt: day(5) }), day(5));
// Précommande payée le 2, remise créée le 5.
assert.deepEqual(orderRateDate({ createdAt: day(5), paidAt: day(2) }), day(2));

console.log("fee-rates.test.ts OK");
