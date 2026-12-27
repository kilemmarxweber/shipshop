import assert from "node:assert/strict";
import { handoverState, orderRefreshMs, othersToHandOver, qrStillNeeded } from "./order-live";

const ready = { status: "READY_FOR_PICKUP", pickupReceipt: { scannedAt: null, redeemedAt: null } };
const scanned = { status: "AWAITING_CONFIRM", pickupReceipt: { scannedAt: "2026-01-01", redeemedAt: null } };
const redeemed = { status: "PICKED_UP", pickupReceipt: { scannedAt: "2026-01-01", redeemedAt: "2026-01-01" } };
const cancelled = { status: "CANCELLED", pickupReceipt: null };

assert.equal(handoverState(ready), "waiting");
assert.equal(handoverState(scanned), "scanned");
assert.equal(handoverState(redeemed), "done");
assert.equal(handoverState(cancelled), "done");

// Après le scan le QR disparaît, sauf s'il reste un article du colis.
assert.equal(qrStillNeeded([scanned]), false);
assert.equal(qrStillNeeded([scanned, ready]), true);
assert.equal(qrStillNeeded([redeemed, cancelled]), false);

// Panier de trois articles : le premier est remis, un seul autre attend encore.
const basket = [{ id: "a", ...scanned }, { id: "b", ...ready }, { id: "c", ...cancelled }];
assert.equal(othersToHandOver("a", basket), 1);
assert.equal(othersToHandOver("b", basket), 0);

// Avant le scan la page relit déjà : c'était la cause du statut figé.
assert.equal(orderRefreshMs([ready]), 5_000);
assert.equal(orderRefreshMs([scanned, ready]), 4_000);
assert.equal(orderRefreshMs([{ status: "PAID" }]), 15_000);
assert.equal(orderRefreshMs([redeemed, cancelled]), false);

console.log("order-live: ok");
