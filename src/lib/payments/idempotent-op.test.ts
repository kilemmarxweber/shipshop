import { strict as assert } from "node:assert";
import { cartCheckoutFingerprint, checkoutPaymentId } from "./checkout-guard";
import { IdempotencyKeyReusedError, replayIfComplete } from "./idempotent-op";

const cart = cartCheckoutFingerprint("u1", [{ productId: "a", quantity: 1 }]);
const other = cartCheckoutFingerprint("u1", [{ productId: "b", quantity: 1 }]);
const paid = { status: "COMPLETED", requestHash: cart, httpStatus: 201, response: { orders: [] } };

// Clé jamais vue : nouvel achat, même si le panier est identique à un ancien.
assert.equal(replayIfComplete(null, cart), null);
// Même clé, même panier : le paiement déjà fait est rendu.
assert.equal(replayIfComplete(paid, cart)?.httpStatus, 201);
// Même clé, panier déjà vidé par ce paiement.
assert.equal(replayIfComplete(paid, "", { allowHashMismatch: true })?.httpStatus, 201);
// Même clé, autre panier : refusé, jamais débité ni confondu avec l'ancien.
assert.throws(() => replayIfComplete(paid, other), IdempotencyKeyReusedError);

// L'ordre des articles ne change pas le panier, la quantité si.
const lines = [{ productId: "a", quantity: 1 }, { productId: "b", quantity: 2 }];
assert.equal(cartCheckoutFingerprint("u1", lines), cartCheckoutFingerprint("u1", [...lines].reverse()));
assert.notEqual(cart, cartCheckoutFingerprint("u1", [{ productId: "a", quantity: 2 }]));

// Une référence de paiement par clé et par client.
assert.equal(checkoutPaymentId("u1", "cle-1"), checkoutPaymentId("u1", "cle-1"));
assert.notEqual(checkoutPaymentId("u1", "cle-1"), checkoutPaymentId("u1", "cle-2"));
assert.notEqual(checkoutPaymentId("u1", "cle-1"), checkoutPaymentId("u2", "cle-1"));

console.log("idempotent-op.test.ts ok");
