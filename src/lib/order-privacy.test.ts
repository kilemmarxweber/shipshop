import assert from "node:assert/strict";
import { ORDER_COURIER_SELECT, hideBodySaleFees, hideSaleFees } from "./order-privacy";

const FEES = ["saleFeeCents", "saleFeeBps", "creatorFeeCents", "shippingFeeCents", "creatorCommissionBps"];

const item = {
  id: "o1",
  productCents: 2000,
  shippingCents: 300,
  totalCents: 2300,
  saleFeeCents: 100,
  saleFeeBps: 500,
  creatorFeeCents: 40,
  shippingFeeCents: 50,
  product: { title: "Sac", creatorCommissionBps: 200 },
};
const shop = { name: "Chez A", contactEmail: "a@b.cd", suspendedReason: "x", organizationId: "g" };
const courier = { name: "Jo", companyId: "c1", shopId: "s1" };
const order = { ...item, shop, courier, handover: { code: "AB", orders: [item, { ...item, id: "o2" }] } };

const safe = hideSaleFees(order);
const json = JSON.stringify(safe);
for (const field of FEES) assert.ok(!json.includes(`"${field}"`), field);

// La fiche boutique reste utile, sans ses champs privés.
assert.deepEqual(safe.shop, { name: "Chez A" });
assert.deepEqual(safe.courier, { name: "Jo" });

// Ce que l'acheteur paie reste visible.
assert.equal(safe.productCents, 2000);
assert.equal(safe.shippingCents, 300);
assert.equal(safe.totalCents, 2300);
assert.equal(safe.product.title, "Sac");
assert.equal(safe.handover.orders.length, 2);
// L'original n'est pas modifié : le serveur s'en sert encore.
assert.equal(order.saleFeeCents, 100);
assert.equal(order.handover.orders[0].product.creatorCommissionBps, 200);

const body = hideBodySaleFees({ order: item, balanceCents: 10 });
assert.ok(!("saleFeeCents" in body.order));
assert.equal(body.balanceCents, 10);
assert.deepEqual(hideBodySaleFees({ error: "x" }), { error: "x" });
assert.equal(hideBodySaleFees(null), null);

// La fiche livreur jointe à une commande ne porte jamais ses papiers.
for (const field of ["email", "passportPhotoUrl", "idFrontUrl", "idBackUrl", "companyId"]) {
  assert.ok(!(field in ORDER_COURIER_SELECT), field);
}

console.log("order-privacy: ok");
