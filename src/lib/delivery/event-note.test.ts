import assert from "node:assert/strict";
import { buyerNote, cleanEventNote, courierNote } from "./event-note";

assert.equal(courierNote("Jo Mbala"), "Livreur assigné : Jo Mbala");

// Anciennes notes : adresse, distance, durée figée et code interne retirés.
assert.equal(
  cleanEventNote("Livreur auto: Jo · base 12 av. Kasa-Vubu, Gombe · 3.2 km de la boutique · ETA 35 min · (FREE)"),
  "Livreur assigné : Jo",
);
assert.equal(
  cleanEventNote("Livreur auto: Jo · 3.2 km · ETA ~20 min · (NEAREST_BUSY) · argent bloqué jusqu’à réception"),
  "Livreur assigné : Jo · argent bloqué jusqu’à réception",
);
assert.equal(
  cleanEventNote("Changement de livreur : A → B (partenaire). Livreur auto: B · base Limete · 1 km · ETA 1 h 5 min"),
  "Changement de livreur : A → B (partenaire). Livreur assigné : B",
);
assert.equal(cleanEventNote("Statut → FULFILLING"), "Commande en préparation");
assert.equal(
  cleanEventNote("Statut → ASSIGNED — Livreur auto: Jo · base Limete · 2 km · ETA 9 min · (FREE)"),
  "Livreur assigné — Livreur assigné : Jo",
);
assert.equal(cleanEventNote("Signalement → SELLER_REPLIED"), "Signalement : la boutique a répondu");

// Le reste ne bouge pas.
for (const note of ["Colis remis au client", "Collecte : A, B → C", "Course cédée à une autre société"]) {
  assert.equal(cleanEventNote(note), note);
}

// Le client voit le changement de livreur, pas le motif donné par la société.
assert.equal(buyerNote("Mission confiée à Paul (avant : Jean) · motif : Jean ne répond plus"), "Mission confiée à Paul (avant : Jean)");
assert.equal(buyerNote("Colis en route"), "Colis en route");

console.log("event-note: ok");
