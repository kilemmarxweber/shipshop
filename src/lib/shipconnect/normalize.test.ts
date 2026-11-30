import assert from "node:assert/strict";
import {
  centsFromMajor,
  normalizeExternalProduct,
} from "@/lib/shipconnect/normalize";

assert.equal(centsFromMajor("12.50"), 1250);
assert.equal(centsFromMajor(9.99), 999);
assert.equal(centsFromMajor("bad", 0), 0);

const normalized = normalizeExternalProduct({
  externalId: "ext-1",
  title: "  Chaussure  ",
  description: "desc",
  priceCents: 1500,
  currency: "usd",
  images: ["https://example.com/a.jpg", ""],
  colors: ["noir"],
  sizes: ["42"],
  quantity: 3,
});

assert.equal(normalized.title, "Chaussure");
assert.equal(normalized.currency, "USD");
assert.equal(normalized.images.length, 1);
assert.equal(normalized.priceCents, 1500);
assert.equal(normalized.quantity, 3);

const clamped = normalizeExternalProduct({
  externalId: "x",
  title: "",
  priceCents: -10,
});
assert.equal(clamped.title, "Produit importé");
assert.equal(clamped.priceCents, 0);

console.log("shipconnect normalize tests ok");
