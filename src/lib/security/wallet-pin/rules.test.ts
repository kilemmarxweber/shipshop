import { strict as assert } from "node:assert";
import { findOperation } from "@/lib/security/wallet-pin/operations";
import {
  attemptsLeft,
  BLOCKED_UNTIL,
  isBlocked,
  lockFor,
  requestFingerprint,
  weakPinReason,
} from "@/lib/security/wallet-pin/rules";
import { scrubValue } from "@/lib/monitoring/sentry-scrub";

// PIN trop simples.
const born = new Date("1994-03-07T00:00:00Z");
for (const pin of ["0000", "7777", "1234", "6789", "4321", "1994", "0703", "0307"]) {
  assert.ok(weakPinReason(pin, born), `${pin} devrait être refusé`);
}
for (const pin of ["12", "12345", "abcd", ""]) assert.ok(weakPinReason(pin));
for (const pin of ["2580", "1357", "9041"]) assert.equal(weakPinReason(pin, born), null);
assert.equal(weakPinReason("1994"), null);

// Blocages : 5 → 15 min, 7 → 1 h, 9 → 24 h, 10 → désactivé.
const now = new Date("2026-01-01T00:00:00Z");
const minutes = (attempt: number) => {
  const { lockedUntil } = lockFor(attempt, now);
  return lockedUntil ? (lockedUntil.getTime() - now.getTime()) / 60_000 : 0;
};
assert.deepEqual([1, 4, 5, 6, 7, 8, 9].map(minutes), [0, 0, 15, 0, 60, 0, 1440]);
assert.equal(lockFor(9, now).disabled, false);
assert.equal(lockFor(10, now).disabled, true);
assert.deepEqual([0, 4, 5, 6, 8, 9, 10].map(attemptsLeft), [5, 1, 2, 1, 1, 1, 0]);

// Empreinte : insensible à l'ordre et à la clé, sensible à tout le reste.
const base = { toUserId: "a", amountCents: 1000, currency: "USD" };
const print = (body: unknown, path = "/api/wallet/transfer") => requestFingerprint("POST", path, body);
assert.equal(print(base), print({ currency: "USD", amountCents: 1000, toUserId: "a", idempotencyKey: "k" }));
assert.notEqual(print(base), print({ ...base, amountCents: 10_000 }));
assert.notEqual(print(base), print({ ...base, toUserId: "b" }));
assert.notEqual(print(base), print({ ...base, currency: "CDF" }));
assert.notEqual(print(base), print(base, "/api/wallet/withdraw"));

// Opérations protégées.
assert.equal(findOperation("/api/wallet/transfer", {}), "wallet.transfer");
assert.equal(findOperation("/api/wallet/deposit", { action: "confirm" }), undefined);
assert.equal(findOperation("/api/shipments/x1", { action: "accept" }), "shipment.pay");
assert.equal(findOperation("/api/shipments/x1", { action: "cancel" }), undefined);
assert.equal(findOperation("/api/shipdeals/x/preorder", { action: "accept_fee" }), "preorder.fee");
assert.equal(findOperation("/api/shipdeals/x/preorder", { action: "resolve_cancel", accept: true }), "preorder.refund");
assert.equal(findOperation("/api/shipdeals/x/preorder", { action: "resolve_cancel", accept: false }), undefined);
assert.equal(findOperation("/api/profile", {}), undefined);

// Jamais de PIN dans les traces ; « shipping » n'est pas un PIN.
assert.deepEqual(scrubValue({ pin: "2580", currentPin: "1357", "x-wallet-pin": "9041", shippingCents: 5 }), {
  pin: "[Filtered]",
  currentPin: "[Filtered]",
  "x-wallet-pin": "[Filtered]",
  shippingCents: 5,
});

// Un compte bloqué par l'admin ne se libère jamais seul.
assert.equal(isBlocked(BLOCKED_UNTIL), true);
assert.equal(isBlocked(new Date(Date.now() + 168 * 3_600_000)), false);

console.log("wallet-pin rules OK");
