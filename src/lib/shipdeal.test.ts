import assert from "node:assert/strict";
import {
  assertTransition,
  computeShipDealAmounts,
  generateShipDealToken,
  isExpired,
  shipDealError,
} from "./shipdeal";

// Scénario 1 — montants : public 100 $, négocié 85 $
{
  const amounts = computeShipDealAmounts({
    publicPriceCents: 10_000,
    negotiatedCents: 8_500,
    quantity: 1,
  });
  assert.equal(amounts.discountCents, 1_500);
  assert.equal(amounts.discountPercent, 15);
  assert.equal(amounts.productLineCents, 8_500);
  assert.equal(amounts.totalCents, 8_500);
}

// Scénario 1b — quantité + livraison
{
  const amounts = computeShipDealAmounts({
    publicPriceCents: 10_000,
    negotiatedCents: 8_500,
    quantity: 2,
    shippingCents: 500,
  });
  assert.equal(amounts.discountCents, 3_000);
  assert.equal(amounts.productLineCents, 17_000);
  assert.equal(amounts.totalCents, 17_500);
}

// Prix négocié > public interdit
{
  let threw = false;
  try {
    computeShipDealAmounts({
      publicPriceCents: 10_000,
      negotiatedCents: 11_000,
      quantity: 1,
    });
  } catch (error) {
    threw = true;
    assert.equal((error as { code?: string }).code, "ABOVE_PUBLIC_PRICE");
  }
  assert.equal(threw, true);
}

// Prix négatif interdit
{
  let threw = false;
  try {
    computeShipDealAmounts({
      publicPriceCents: 10_000,
      negotiatedCents: -1,
      quantity: 1,
    });
  } catch {
    threw = true;
  }
  assert.equal(threw, true);
}

// Transitions
assert.doesNotThrow(() => assertTransition("PENDING", "ACCEPTED"));
assert.doesNotThrow(() => assertTransition("ACCEPTED", "PAID"));
assert.doesNotThrow(() => assertTransition("PENDING", "CANCELLED"));
{
  let threw = false;
  try {
    assertTransition("PAID", "CANCELLED");
  } catch {
    threw = true;
  }
  assert.equal(threw, true);
}

// Expiration
assert.equal(
  isExpired({
    status: "PENDING",
    expiresAt: new Date(Date.now() - 1_000),
  }),
  true,
);
assert.equal(
  isExpired({
    status: "PENDING",
    expiresAt: new Date(Date.now() + 60_000),
  }),
  false,
);

// Token non prévisible
const a = generateShipDealToken();
const b = generateShipDealToken();
assert.notEqual(a, b);
assert.ok(a.length >= 32);

const err = shipDealError("x", "FORBIDDEN_BUYER", 403);
assert.equal(err.code, "FORBIDDEN_BUYER");
assert.equal(err.status, 403);

console.log("shipdeal.test.ts: ok");
