import assert from "node:assert/strict";
import { composeAddress } from "./address";

const at = (parcelle: string, avenue = "") =>
  composeAddress({ city: "Kinshasa", commune: "Lemba", quartier: "Righini", avenue, parcelle });

// Un numéro reste un numéro.
assert.equal(at("45"), "Parcelle n° 45, Q. Righini, C. Lemba, Kinshasa");
assert.equal(at("12 bis", "Kabinda"), "Av. Kabinda n° 12 bis, Q. Righini, C. Lemba, Kinshasa");
assert.equal(at("n° 7/B", "Kabinda"), "Av. Kabinda n° 7/B, Q. Righini, C. Lemba, Kinshasa");

// Un point de repère est écrit tel quel, jamais « Parcelle n° Église ».
assert.equal(at("Église Saint-Paul"), "Église Saint-Paul, Q. Righini, C. Lemba, Kinshasa");
assert.equal(at("2e rue à gauche", "Kabinda"), "Av. Kabinda, 2e rue à gauche, Q. Righini, C. Lemba, Kinshasa");
assert.equal(at("45, face au marché"), "45, face au marché, Q. Righini, C. Lemba, Kinshasa");

// Champs vides : rien de plus que la ville.
assert.equal(composeAddress({ city: " Kinshasa ", parcelle: "  " }), "Kinshasa");

console.log("address: ok");
