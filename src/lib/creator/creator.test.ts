/**
 * ShopCreator — tests purs (code, heure d'ouverture, commission, corps d'une ouverture).
 *   node --import tsx src/lib/creator/creator.test.ts
 */
import assert from "node:assert/strict";
import { creatorFeeCents } from "@/lib/platform-fee-math";
import {
  ATTRIBUTION_MS,
  creatorCodeOf,
  creatorGainCents,
  visitBodySchema,
  visitOpenedAt,
} from "./creator";

// Code public = identifiant du compte, s'il a le format d'un lien.
assert.equal(creatorCodeOf("Jx8cTq2kP0aZ9mN4rL7vW1yB3dF5hG6s"), "Jx8cTq2kP0aZ9mN4rL7vW1yB3dF5hG6s");
assert.equal(creatorCodeOf("cm5x0k2q90000ab12cd34ef56"), "cm5x0k2q90000ab12cd34ef56");
assert.equal(creatorCodeOf("seed.vendeur.kinshasa"), null, "point : compte d'essai");
assert.equal(creatorCodeOf("ab"), null, "trop court");
assert.equal(creatorCodeOf("x".repeat(33)), null, "trop long");
assert.equal(creatorCodeOf(null), null);
assert.equal(creatorCodeOf(""), null);

// Heure d'ouverture : âge annoncé, borné à 0–7 jours, jamais dans le futur.
const now = new Date("2027-01-10T12:00:00Z");
assert.equal(visitOpenedAt(now, 60_000).getTime(), now.getTime() - 60_000);
assert.equal(visitOpenedAt(now, -5_000).getTime(), now.getTime(), "âge négatif : maintenant");
assert.equal(visitOpenedAt(now, 30 * 86_400_000).getTime(), now.getTime() - ATTRIBUTION_MS, "plus vieux que 7 jours : borné");
assert.equal(visitOpenedAt(now, Number.NaN).getTime(), now.getTime());
assert.equal(visitOpenedAt(now, undefined).getTime(), now.getTime());
assert.equal(visitOpenedAt(now, Number.POSITIVE_INFINITY).getTime(), now.getTime());

// Commission : la même que la retenue faite au vendeur, jamais plus que le prix.
for (const [price, bps] of [
  [5000, 1000],
  [999, 333],
  [1, 5000],
  [0, 2000],
  [12_345, 0],
] as const) {
  assert.equal(creatorGainCents(price, bps), creatorFeeCents(price, bps), `${price} × ${bps}`);
}
assert.equal(creatorGainCents(5000, 1000), 500);
assert.equal(creatorGainCents(999, 333), 33, "arrondi vers le bas");
assert.equal(creatorGainCents(5000, null), 0);
assert.ok(creatorGainCents(100, 10_000) <= 100);

// Corps d'une ouverture : un code OU un live, jamais les deux, jamais aucun.
const ok = (body: unknown) => visitBodySchema.safeParse(body).success;
assert.ok(ok({ productId: "p1", code: "Jx8cTq2kP0aZ9mN4rL7vW1yB3dF5hG6s", ageMs: 1000 }));
assert.ok(ok({ productId: "p1", liveId: "live1" }));
assert.ok(!ok({ productId: "p1", code: "abc123", liveId: "live1" }), "les deux");
assert.ok(!ok({ productId: "p1" }), "aucun");
assert.ok(!ok({ productId: "p1", code: "a b c" }), "code hors format");
assert.ok(!ok({ productId: "", code: "abc123" }), "produit vide");
assert.ok(!ok({ productId: "p1", code: "abc123", ageMs: "1000" }), "âge en texte");
assert.ok(!ok(null));

console.log("ok - ShopCreator (règles)");
