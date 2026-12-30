import assert from "node:assert/strict";
import { cancelSituation, needsRequest, type CancelOrderState } from "./rules";

const base: CancelOrderState = {
  status: "PAID",
  courierPickedUpAt: null,
  returnedAt: null,
  escrowReleasedAt: null,
  receipt: { redeemedAt: null, scannedAt: null },
  hasLoss: false,
};
const is = (state: Partial<CancelOrderState>, role: "BUYER" | "SHOP" | "PLATFORM", expected: string) =>
  assert.equal(cancelSituation({ ...base, ...state }, role), expected, `${role} ${JSON.stringify(state)}`);

const now = new Date();

// Rien n'est parti : annulation immédiate, pas de demande.
for (const role of ["BUYER", "SHOP", "PLATFORM"] as const) {
  is({}, role, "DIRECT");
  is({ status: "ASSIGNED" }, role, "DIRECT");
  is({ status: "CANCELLED" }, role, "CLOSED");
  is({ hasLoss: true }, role, "LOSS");
  is({ escrowReleasedAt: now, status: "DELIVERED" }, role, "DELIVERED");
  is({ status: "AWAITING_CONFIRM" }, role, "HANDOVER");
}

// Colis chez le livreur : demande pour tous.
is({ status: "FULFILLING", courierPickedUpAt: now }, "BUYER", "WITH_COURIER");
is({ status: "OUT_FOR_DELIVERY", courierPickedUpAt: now }, "SHOP", "WITH_COURIER");
// Rendu à la boutique : de nouveau direct pour elle.
is({ status: "OUT_FOR_DELIVERY", courierPickedUpAt: now, returnedAt: now }, "SHOP", "DIRECT");
// Livraison échouée : le client annule seul, comme avant ; la boutique attend le colis.
is({ status: "FAILED", courierPickedUpAt: now }, "BUYER", "DIRECT");
is({ status: "FAILED", courierPickedUpAt: now }, "SHOP", "WITH_COURIER");
// Sur la route sans livreur : le client et l'équipe attendent le retour.
is({ status: "OUT_FOR_DELIVERY" }, "BUYER", "ON_THE_WAY");
is({ status: "OUT_FOR_DELIVERY" }, "PLATFORM", "ON_THE_WAY");

assert.equal(needsRequest("DIRECT"), false);
assert.equal(needsRequest("WITH_COURIER"), true);
assert.equal(needsRequest("DELIVERED"), true);

console.log("cancel-request rules: ok");
