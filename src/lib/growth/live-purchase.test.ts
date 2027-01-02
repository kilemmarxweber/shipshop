import assert from "node:assert/strict";
import {
  LIVE_PURCHASE_QUEUE,
  livePurchaseBuyerName,
  readLastGiftBurst,
  readPurchaseBursts,
  readShowcaseIds,
  showcaseRow,
  transientOverlayRows,
  withGiftBurst,
  withPurchaseBurst,
  type LivePurchaseBurst,
} from "@/lib/growth/live-overlays";

function burst(n: number): LivePurchaseBurst {
  return {
    id: `pb_${n}`,
    buyerName: "Marie K.",
    buyerImage: null,
    productId: `prod-${n}`,
    productTitle: `Robe ${n}`,
    productImage: null,
    amountCents: 2500 + n,
    currency: "USD",
    quantity: 1,
    at: 1_000 + n,
  };
}

// Nom public : prénom + initiale.
assert.equal(livePurchaseBuyerName("Marie Kabila"), "Marie K.");
assert.equal(livePurchaseBuyerName("  jean  pierre  mbuyi "), "jean M.");
assert.equal(livePurchaseBuyerName("Aline"), "Aline");
assert.equal(livePurchaseBuyerName(null), "Un client");

// Un achat s'ajoute sans toucher aux overlays éditables.
const text = { id: "ov_1", kind: "text", text: "Promo", x: 10, y: 10, scale: 1 };
const once = withPurchaseBurst([text], burst(1));
assert.ok(once);
assert.equal(readPurchaseBursts(once).length, 1);
assert.deepEqual(once[0], text);

// Même commande rejouée : pas de seconde annonce.
assert.equal(withPurchaseBurst(once, burst(1)), null);

// File limitée aux derniers achats, du plus ancien au plus récent.
let list: unknown[] = [text];
for (let i = 1; i <= LIVE_PURCHASE_QUEUE + 3; i++) {
  list = withPurchaseBurst(list, burst(i)) ?? list;
}
const queue = readPurchaseBursts(list);
assert.equal(queue.length, LIVE_PURCHASE_QUEUE);
assert.equal(queue.at(-1)?.id, `pb_${LIVE_PURCHASE_QUEUE + 3}`);
assert.equal(queue[0]?.id, "pb_4");

// La sélection choisie avant le direct : dans l'ordre, sans doublon, gardée.
const picked = [showcaseRow(["b", "a", "b"]), text];
assert.deepEqual(readShowcaseIds(picked), ["b", "a"]);
assert.deepEqual(readShowcaseIds(transientOverlayRows(picked)), ["b", "a"]);
assert.deepEqual(readShowcaseIds(withPurchaseBurst(picked, burst(99))), ["b", "a"]);
assert.deepEqual(readShowcaseIds(withGiftBurst(picked, 100)), ["b", "a"]);
assert.deepEqual(readShowcaseIds([text]), []);

// Cadeau + achats survivent à une réécriture des overlays par le diffuseur.
const withGift = withGiftBurst(list, 200);
const kept = transientOverlayRows(withGift);
assert.equal(readPurchaseBursts(kept).length, LIVE_PURCHASE_QUEUE);
assert.equal(readLastGiftBurst(kept)?.amountCents, 200);
assert.equal(
  kept.some((row) => (row as { kind?: string }).kind === "text"),
  false,
);

console.log("live-purchase.test OK");
