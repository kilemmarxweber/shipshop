import assert from "node:assert/strict";
import { cartVariant, cartVariantKey, variantLabel } from "./cart-variant";

const product = { colors: ["Noir", "Rouge"], sizes: ["M", "XL"] };
assert.equal(cartVariant(product), null);
assert.equal(cartVariant(product, " ", ""), null);
assert.deepEqual(cartVariant(product, "noir", " xl"), { optionColor: "Noir", optionSize: "XL" });
assert.throws(() => cartVariant(product, "Vert", "M"), /couleur/);
assert.throws(() => cartVariant({ colors: [], sizes: ["M"] }, "Noir", "M"), /couleur/);
assert.equal(cartVariantKey(null), "");
assert.notEqual(
  cartVariantKey({ optionColor: "Noir", optionSize: "M" }),
  cartVariantKey({ optionColor: "Noir", optionSize: "XL" }),
);
assert.equal(variantLabel({ optionColor: "Noir", optionSize: "XL" }), "Noir · XL");
assert.equal(variantLabel({ optionColor: null, optionSize: "XL" }), "XL");
assert.equal(variantLabel({}), null);
console.log("cart-variant.test : OK");
