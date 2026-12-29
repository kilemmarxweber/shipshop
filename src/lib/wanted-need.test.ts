/**
 * Articles recherchés — tests purs.
 *   node --import tsx src/lib/wanted-need.test.ts
 */
import assert from "node:assert/strict";
import { decodeNeedCursor, encodeNeedCursor, needKey, needScore } from "./wanted-need";

// Même article : majuscules, accents, espaces et tirets ne comptent pas.
for (const same of ["iphone 13", "IPHONE-13", "  iPhone  13 ", "iPhone13"]) {
  assert.equal(needKey(same), needKey("iPhone 13"), same);
}
assert.equal(needKey("Réfrigérateur"), needKey("refrigerateur"));
assert.equal(needKey("T-shirt"), needKey("tshirt"));
assert.equal(needKey("Nœud"), needKey("noeud"));
// Articles différents.
assert.notEqual(needKey("iPhone 13 Pro"), needKey("iPhone 13"));
assert.notEqual(needKey("Samsung S20+"), needKey("Samsung S20"));
// Un titre sans lettre garde une clé.
assert.ok(needKey("🎧").length > 0);

const now = new Date("2026-12-29T12:00:00Z");
const daysAgo = (days: number) => new Date(now.getTime() - days * 86_400_000);
const score = (buyers: number, interested: number, days: number) =>
  needScore({ buyers, interested, lastRequestAt: daysAgo(days) });

// 1. La demande d'abord, 2. la fraîcheur, 3. l'intérêt.
assert.ok(score(10, 0, 0) > score(2, 0, 0));
assert.ok(score(2, 0, 0) > score(2, 0, 1));
assert.ok(score(2, 5, 0) > score(2, 4, 0));
assert.ok(score(8, 0, 0) > score(1, 8, 0), "8 demandes pèsent plus que 8 intéressés");
// Deux fois plus de demandes = trois jours.
assert.ok(Math.abs(score(8, 0, 3) - score(4, 0, 0)) < 1e-9);
// Un ancien succès ne reste pas en tête.
assert.ok(score(3, 0, 0) > score(20, 0, 12));
assert.equal(score(0, 50, 0), 0, "plus aucune demande : hors classement");

// Le curseur rend le score exact ; un curseur abîmé est refusé.
const exact = score(7, 3, 2.123);
assert.deepEqual(decodeNeedCursor(encodeNeedCursor(exact, "abc")), { score: exact, id: "abc" });
for (const bad of ["", "zz", encodeNeedCursor(Number.NaN, "a"), encodeNeedCursor(1, ""), Buffer.from("1|a|b").toString("base64url")]) {
  assert.equal(decodeNeedCursor(bad), null, bad);
}
console.log("ok - articles recherchés");
