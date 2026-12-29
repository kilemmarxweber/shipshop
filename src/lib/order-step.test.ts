import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { basename } from "node:path";
import { DELIVERY_STAGES, currentStage, type DeliveryStage } from "./delivery/stages";
import { dictionaries } from "./i18n/dictionaries";
import { ORDER_STEPS, isTransitStepActive, orderStep, type OrderStep } from "./order-step";

const STATUSES = [
  "PAID",
  "ASSIGNED",
  "FULFILLING",
  "OUT_FOR_DELIVERY",
  "READY_FOR_PICKUP",
  "AWAITING_CONFIRM",
  "PICKED_UP",
  "DELIVERED",
  "FAILED",
  "REFUNDED",
  "CANCELLED",
];

/** Ce que la liste peut afficher pour chaque étape montrée par le suivi. */
const SAME: Record<DeliveryStage, OrderStep[]> = {
  PENDING: ["PAID", "FULFILLING", "READY_FOR_PICKUP"],
  ASSIGNED: ["ASSIGNED", "PAID"],
  COURIER_ARRIVING_AT_STORE: ["COURIER_TO_SHOP"],
  PICKED_UP: ["COLLECTED"],
  IN_TRANSIT: ["OUT_FOR_DELIVERY"],
  NEAR_DESTINATION: ["NEAR"],
  ARRIVED: ["ARRIVED"],
  DELIVERED: ["AWAITING_CONFIRM", "DELIVERED", "PICKED_UP"],
  DELIVERY_FAILED: ["FAILED"],
  RETURNED: ["RETURNED"],
  CANCELLED: ["CANCELLED", "REFUNDED"],
};

// La liste et le suivi disent la même chose, pour toutes les combinaisons
// possibles (un statut « livreur assigné » sans livreur n'existe pas).
for (const status of STATUSES) {
  for (const deliveryStage of [null, ...DELIVERY_STAGES]) {
    for (const courierId of ["c", null]) {
      const order = { status, deliveryStage, courierId, fulfillmentType: "DELIVERY" };
      if (!courierId && status === "ASSIGNED") continue;
      const tracking = currentStage(order);
      const list = orderStep(order);
      assert.ok(
        SAME[tracking].includes(list),
        `${status} · ${deliveryStage} · livreur ${courierId} : suivi ${tracking}, liste ${list}`,
      );
    }
  }
}

// Le cas du rapport : livreur attribué, colis encore à la boutique.
{
  const order = { status: "ASSIGNED", deliveryStage: "ASSIGNED", courierId: "c", fulfillmentType: "DELIVERY" };
  assert.equal(orderStep(order), "ASSIGNED");
  assert.equal(isTransitStepActive(order), false, "« En route » n'est pas allumé avant le départ");
  assert.equal(isTransitStepActive({ ...order, deliveryStage: "PICKED_UP" }), false);
  assert.equal(isTransitStepActive({ ...order, status: "OUT_FOR_DELIVERY" }), true);
  assert.equal(orderStep({ ...order, status: "OUT_FOR_DELIVERY" }), "OUT_FOR_DELIVERY");
  assert.equal(orderStep({ ...order, status: "OUT_FOR_DELIVERY", deliveryStage: "NEAR_DESTINATION" }), "NEAR");
}

// La boutique prépare, aucun livreur : jamais « Livreur assigné ».
{
  const order = { status: "FULFILLING", deliveryStage: null, courierId: null, fulfillmentType: "DELIVERY" };
  assert.equal(orderStep(order), "FULFILLING");
  assert.equal(currentStage(order), "PENDING");
  // Livreur retiré : son ancienne étape ne reste pas affichée.
  assert.equal(orderStep({ ...order, deliveryStage: "COURIER_ARRIVING_AT_STORE" }), "FULFILLING");
}

// Retrait en boutique : le statut suffit, l'étape du colis n'existe pas.
{
  const pickup = { status: "READY_FOR_PICKUP", fulfillmentType: "PICKUP" };
  assert.equal(orderStep(pickup), "READY_FOR_PICKUP");
  assert.equal(isTransitStepActive(pickup), true);
  assert.equal(isTransitStepActive({ status: "PAID", fulfillmentType: "PICKUP" }), false);
}

// Un statut futur ne montre jamais son code.
assert.equal(orderStep({ status: "SOMETHING_NEW", fulfillmentType: "DELIVERY" }), "OTHER");
for (const locale of ["fr", "en", "pt"] as const) {
  const words = dictionaries[locale].orderStatus;
  for (const step of ORDER_STEPS) {
    assert.ok(words[step]?.trim(), `${locale} : mot manquant pour ${step}`);
    assert.doesNotMatch(words[step], /_|^[A-Z]{3,}$/, `${locale} : ${step} montre un code`);
  }
}

// Même fichier dans l'app jumelle, à côté : shop ↔ ShipShop, shop-audit ↔ ShipShop-audit.
const twin = `../${basename(process.cwd()).replace(/^shop/, "ShipShop")}`;
for (const app of [twin, "../ShipShop"]) {
  const copy = `${app}/src/order-step.ts`;
  if (!existsSync(copy)) continue;
  const read = (path: string) => readFileSync(path, "utf8").replaceAll("\r\n", "\n");
  assert.equal(read(copy), read("src/lib/order-step.ts"), `${copy} doit rester identique`);
  break;
}

console.log("order-step: OK");
