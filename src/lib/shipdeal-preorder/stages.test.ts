import assert from "node:assert/strict";
import {
  assertStageTransition,
  canDeclareReady,
  canTransitionStage,
  isCancellableStage,
  nextStagesFor,
  PREORDER_STAGES,
  stageForAllocation,
  TERMINAL_PREORDER_STAGES,
  type PreorderActor,
  type PreorderStage,
} from "./stages";
import { sameVariant, variantKey } from "./variant";

function code(fn: () => void) {
  try {
    fn();
  } catch (error) {
    return (error as { code?: string }).code;
  }
  return null;
}

// Parcours nominal retrait
{
  const path: [PreorderStage, PreorderStage, PreorderActor][] = [
    ["SUPPLY_PENDING", "SUPPLYING", "SELLER"],
    ["SUPPLYING", "PARTIALLY_RECEIVED", "SYSTEM"],
    ["PARTIALLY_RECEIVED", "RECEIVED", "SYSTEM"],
    ["RECEIVED", "READY", "SELLER"],
    ["READY", "FULFILLMENT_SELECTED", "BUYER"],
    ["FULFILLMENT_SELECTED", "COMPLETED", "SYSTEM"],
  ];
  for (const [from, to, by] of path) assertStageTransition(from, to, by);
}

// Parcours nominal livraison (frais payés à part)
{
  assertStageTransition("READY", "DELIVERY_REQUESTED", "BUYER");
  assertStageTransition("DELIVERY_REQUESTED", "DELIVERY_FEE_PENDING", "SYSTEM");
  assertStageTransition("DELIVERY_FEE_PENDING", "FULFILLMENT_SELECTED", "BUYER");
  // frais refusés → retour au choix
  assertStageTransition("DELIVERY_FEE_PENDING", "READY", "BUYER");
}

// Mode automatique : le système peut déclarer prêt
assertStageTransition("RECEIVED", "READY", "SYSTEM");

// Interdits : sauter la réception, l'acheteur qui se déclare prêt, etc.
assert.equal(code(() => assertStageTransition("SUPPLY_PENDING", "READY", "SELLER")), "INVALID_STAGE");
assert.equal(code(() => assertStageTransition("RECEIVED", "READY", "BUYER")), "FORBIDDEN_STAGE");
assert.equal(code(() => assertStageTransition("READY", "COMPLETED", "SELLER")), "INVALID_STAGE");
// livraison non payée : pas de remise confirmée
assert.equal(code(() => assertStageTransition("DELIVERY_FEE_PENDING", "COMPLETED", "SYSTEM")), "INVALID_STAGE");
assert.equal(code(() => assertStageTransition("DELIVERY_REQUESTED", "FULFILLMENT_SELECTED", "BUYER")), "INVALID_STAGE");
// le vendeur ne choisit pas la livraison à la place de l'acheteur
assert.equal(code(() => assertStageTransition("READY", "DELIVERY_REQUESTED", "SELLER")), "FORBIDDEN_STAGE");
// l'acheteur ne s'auto-annule pas : il demande
assert.equal(code(() => assertStageTransition("SUPPLYING", "CANCELLED", "BUYER")), "FORBIDDEN_STAGE");
assertStageTransition("SUPPLYING", "CANCEL_REQUESTED", "BUYER");
assertStageTransition("CANCEL_REQUESTED", "CANCELLED", "SELLER");
assertStageTransition("CANCEL_REQUESTED", "SUPPLYING", "SELLER");
assertStageTransition("CANCELLED", "REFUNDED", "SYSTEM");
assertStageTransition("UNAVAILABLE", "REFUNDED", "SYSTEM");
assert.equal(code(() => assertStageTransition("READY", "READY", "SELLER")), "SAME_STAGE");

// Une fois la remise lancée, plus d'annulation directe : seul le moteur de
// commandes (remboursement de la commande de remise) clôt la précommande
assert.equal(canTransitionStage("FULFILLMENT_SELECTED", "CANCELLED", "SELLER"), false);
assert.equal(canTransitionStage("FULFILLMENT_SELECTED", "CANCELLED", "SYSTEM"), true);
assert.equal(canTransitionStage("FULFILLMENT_SELECTED", "READY", "SYSTEM"), false);
assert.equal(isCancellableStage("FULFILLMENT_SELECTED"), false);
assert.equal(isCancellableStage("READY"), true);

// Les étapes terminales n'ont aucune sortie pour l'acheteur ni le vendeur.
// Seule exception, par le système : remboursement après remise décidé par
// l'équipe Kuetu Shop (COMPLETED → REFUNDED).
for (const stage of TERMINAL_PREORDER_STAGES) {
  for (const actor of ["BUYER", "SELLER"] as const) {
    assert.deepEqual(nextStagesFor(stage, actor), []);
  }
}
assert.deepEqual(nextStagesFor("COMPLETED", "SYSTEM"), ["REFUNDED"]);
assert.deepEqual(nextStagesFor("REFUNDED", "SYSTEM"), []);
// Toute étape non terminale a au moins une sortie
for (const stage of PREORDER_STAGES) {
  if (TERMINAL_PREORDER_STAGES.has(stage)) continue;
  const all = (["BUYER", "SELLER", "SYSTEM"] as const).flatMap((a) => nextStagesFor(stage, a));
  assert.ok(all.length > 0, `${stage} sans sortie`);
}

// Réception partielle : seules les unités reçues comptent
assert.equal(stageForAllocation({ allocatedQty: 0, quantity: 3, hasSupply: false }), "SUPPLY_PENDING");
assert.equal(stageForAllocation({ allocatedQty: 0, quantity: 3, hasSupply: true }), "SUPPLYING");
assert.equal(stageForAllocation({ allocatedQty: 2, quantity: 3, hasSupply: true }), "PARTIALLY_RECEIVED");
assert.equal(stageForAllocation({ allocatedQty: 3, quantity: 3, hasSupply: true }), "RECEIVED");
assert.equal(code(() => stageForAllocation({ allocatedQty: 4, quantity: 3, hasSupply: true })), "OVER_ALLOCATED");

// Désattribution d'un colis reçu : chaque étape calculée doit être atteignable
for (const allocatedQty of [0, 1, 2]) {
  for (const hasSupply of [true, false]) {
    const next = stageForAllocation({ allocatedQty, quantity: 3, hasSupply });
    assert.equal(canTransitionStage("RECEIVED", next, "SYSTEM"), true, `RECEIVED→${next}`);
    assert.equal(canTransitionStage("PARTIALLY_RECEIVED", next, "SYSTEM") || next === "PARTIALLY_RECEIVED", true);
  }
}
assert.equal(canTransitionStage("RECEIVED", "SUPPLYING", "BUYER"), false);

// « Prêt » seulement quand tout est attribué
assert.equal(canDeclareReady({ stage: "PARTIALLY_RECEIVED", allocatedQty: 2, quantity: 3 }), false);
assert.equal(canDeclareReady({ stage: "RECEIVED", allocatedQty: 2, quantity: 3 }), false);
assert.equal(canDeclareReady({ stage: "RECEIVED", allocatedQty: 3, quantity: 3 }), true);

// Variantes : rapprochement exact, insensible à la casse / aux espaces
assert.equal(variantKey(null, null), "");
assert.equal(variantKey(" Noir ", "XL"), "noir|xl");
assert.equal(sameVariant({ optionColor: "Noir", optionSize: "XL" }, { optionColor: "noir", optionSize: " xl" }), true);
// mauvaise variante → refus
assert.equal(sameVariant({ optionColor: "Noir", optionSize: "XL" }, { optionColor: "Noir", optionSize: "L" }), false);
assert.equal(sameVariant({ optionColor: "Rouge" }, { optionColor: null }), false);

console.log("shipdeal-preorder/stages.test.ts OK");
