import assert from "node:assert/strict";
import { findVariant, firstVariant, optionInStock, type VariantView } from "./pick";
import {
  basePriceCents,
  checkVariants,
  keepsVariant,
  planVariantUpdate,
  VariantInputError,
  variantName,
  variantsInputSchema,
  variantTotals,
  variantUnitPrice,
} from "./variants";

const tee = { colors: ["Noir", "Rouge"], sizes: ["M", "XL"] };
const noPromo = { priceCents: 1000, compareAtCents: null, promoPercent: null, activePromoId: null, quantity: 5 };

function throwsCode(fn: () => unknown, code: string, status?: number) {
  assert.throws(fn, (error: unknown) => {
    assert.ok(error instanceof VariantInputError, String(error));
    assert.equal(error.code, code);
    if (status) assert.equal(error.status, status);
    return true;
  });
}

// --- checkVariants ---
{
  const rows = checkVariants(tee, [
    { optionColor: " noir ", optionSize: "m", priceCents: 1200, quantity: 3, sku: " TS-N-M " },
    { optionColor: "Rouge", optionSize: "XL", priceCents: 1500, quantity: 0 },
  ]);
  assert.deepEqual(rows[0], {
    optionColor: "Noir",
    optionSize: "M",
    variantKey: "noir|m",
    priceCents: 1200,
    quantity: 3,
    sku: "TS-N-M",
  });
  assert.equal(rows[1].sku, null);
  assert.equal(rows[1].variantKey, "rouge|xl");
  assert.deepEqual(checkVariants(tee, []), []);
}
throwsCode(() => checkVariants(tee, [{ optionColor: "Noir", priceCents: 1000, quantity: 1 }]), "VARIANTS_INVALID");
throwsCode(() => checkVariants(tee, [{ optionColor: "Vert", optionSize: "M", priceCents: 1000, quantity: 1 }]), "VARIANTS_INVALID");
throwsCode(
  () =>
    checkVariants(tee, [
      { optionColor: "Noir", optionSize: "M", priceCents: 1000, quantity: 1 },
      { optionColor: "NOIR", optionSize: "m", priceCents: 2000, quantity: 1 },
    ]),
  "VARIANTS_INVALID",
);
// Couleurs seulement : pas de taille permise.
{
  const colorsOnly = { colors: ["Noir"], sizes: [] };
  assert.equal(checkVariants(colorsOnly, [{ optionColor: "Noir", priceCents: 900, quantity: 2 }])[0].variantKey, "noir|");
  throwsCode(
    () => checkVariants(colorsOnly, [{ optionColor: "Noir", optionSize: "M", priceCents: 900, quantity: 2 }]),
    "VARIANTS_INVALID",
  );
}
throwsCode(
  () => checkVariants({ colors: [], sizes: [] }, [{ priceCents: 900, quantity: 2 }]),
  "VARIANTS_INVALID",
);
// Schéma : prix minimum 1, stock jamais négatif, 100 lignes max.
assert.equal(variantsInputSchema.safeParse([{ priceCents: 99, quantity: 1 }]).success, false);
assert.equal(variantsInputSchema.safeParse([{ priceCents: 100, quantity: -1 }]).success, false);
assert.equal(variantsInputSchema.safeParse(Array.from({ length: 101 }, () => ({ priceCents: 100, quantity: 1 }))).success, false);

// --- totaux, nom, prix ---
assert.deepEqual(variantTotals([{ priceCents: 1500, quantity: 2 }, { priceCents: 1200, quantity: 0 }]), {
  quantity: 2,
  priceCents: 1200,
});
assert.equal(variantName({ optionColor: "Noir", optionSize: "M" }), "Noir · M");
assert.equal(variantName({ optionColor: null, optionSize: "M" }), "M");
assert.deepEqual(variantUnitPrice(noPromo, { priceCents: 1500 }), { priceCents: 1500, compareAtCents: null });
{
  const promo = { priceCents: 800, compareAtCents: 1000, promoPercent: 20, activePromoId: "p1" };
  assert.deepEqual(variantUnitPrice(promo, { priceCents: 1500 }), { priceCents: 1200, compareAtCents: 1500 });
  assert.equal(basePriceCents(promo), 1000);
  assert.equal(basePriceCents(noPromo), 1000);
}
assert.equal(keepsVariant({ colors: ["Noir"], sizes: ["M"] }, checkVariants(tee, [{ optionColor: "Noir", optionSize: "M", priceCents: 100, quantity: 1 }])[0]), true);
assert.equal(keepsVariant({ colors: ["Rouge"], sizes: ["M"] }, checkVariants(tee, [{ optionColor: "Noir", optionSize: "M", priceCents: 100, quantity: 1 }])[0]), false);

// --- planVariantUpdate ---
const stored = checkVariants(tee, [
  { optionColor: "Noir", optionSize: "M", priceCents: 1000, quantity: 2 },
  { optionColor: "Noir", optionSize: "XL", priceCents: 1400, quantity: 3 },
  { optionColor: "Rouge", optionSize: "M", priceCents: 1200, quantity: 0 },
]);
const withVariants = { ...noPromo, quantity: 5, priceCents: 1000 };

// Article sans variantes : comme avant.
assert.deepEqual(planVariantUpdate({ product: tee, optionsChanged: false, stored: [], current: noPromo, quantity: 9 }), {
  rows: null,
  derived: null,
});
// Titre seulement : rien n'est réécrit, le prix reste le plus petit.
{
  const plan = planVariantUpdate({ product: tee, optionsChanged: false, stored, current: withVariants });
  assert.equal(plan.rows, null);
  assert.deepEqual(plan.derived, { quantity: 5, priceCents: 1000, endPromo: false });
}
// Ancienne application : même stock et même prix renvoyés → accepté ; autre valeur → refus.
assert.doesNotThrow(() =>
  planVariantUpdate({ product: tee, optionsChanged: false, stored, current: withVariants, quantity: 5, priceCents: 1000 }),
);
throwsCode(
  () => planVariantUpdate({ product: tee, optionsChanged: false, stored, current: withVariants, quantity: 8 }),
  "VARIANT_STOCK",
  409,
);
throwsCode(
  () => planVariantUpdate({ product: tee, optionsChanged: false, stored, current: withVariants, priceCents: 900 }),
  "VARIANT_PRICE",
  409,
);
throwsCode(
  () => planVariantUpdate({ product: tee, optionsChanged: false, stored, current: withVariants, currencyChanged: true }),
  "VARIANT_PRICE",
  409,
);
// Variantes envoyées : le stock global et le prix global envoyés sont ignorés.
{
  const plan = planVariantUpdate({
    product: tee,
    optionsChanged: false,
    stored,
    current: withVariants,
    quantity: 99,
    priceCents: 100,
    variants: [
      { optionColor: "Noir", optionSize: "M", priceCents: 1100, quantity: 4 },
      { optionColor: "Rouge", optionSize: "XL", priceCents: 1300, quantity: 1 },
    ],
  });
  assert.equal(plan.rows?.length, 2);
  assert.deepEqual(plan.derived, { quantity: 5, priceCents: 1100, endPromo: false });
}
// Couleur retirée : ses variantes partent, le stock suit.
{
  const plan = planVariantUpdate({
    product: { colors: ["Noir"], sizes: tee.sizes },
    optionsChanged: true,
    stored,
    current: withVariants,
  });
  assert.deepEqual(plan.rows?.map((row) => row.variantKey), ["noir|m", "noir|xl"]);
  assert.deepEqual(plan.derived, { quantity: 5, priceCents: 1000, endPromo: false });
}
// Toutes les tailles retirées : plus aucune variante, l'article redevient simple.
{
  const plan = planVariantUpdate({ product: { colors: tee.colors, sizes: [] }, optionsChanged: true, stored, current: withVariants });
  assert.deepEqual(plan, { rows: [], derived: null });
}
// variants: [] : retirées.
assert.deepEqual(planVariantUpdate({ product: tee, optionsChanged: false, stored, current: withVariants, variants: [] }), {
  rows: [],
  derived: null,
});

// Réduction en cours (-20 %, prix de base 1000).
const promo = { priceCents: 800, compareAtCents: 1000, promoPercent: 20, activePromoId: "p1", quantity: 5 };
// Stock seulement : la réduction reste, prix inchangé.
{
  const plan = planVariantUpdate({
    product: tee,
    optionsChanged: false,
    stored,
    current: promo,
    variants: stored.map((row) => ({ ...row, quantity: row.quantity + 1 })),
  });
  assert.deepEqual(plan.derived, { quantity: 8, endPromo: false });
}
// Un prix de variante change : la réduction s'arrête (comme pour le prix d'un article).
{
  const plan = planVariantUpdate({
    product: tee,
    optionsChanged: false,
    stored,
    current: promo,
    variants: stored.map((row, i) => ({ ...row, priceCents: i === 1 ? 1600 : row.priceCents })),
  });
  assert.deepEqual(plan.derived, { quantity: 5, priceCents: 1000, endPromo: true });
}
// Variante la moins chère retirée : réduction gardée, nouveau « à partir de ».
{
  const plan = planVariantUpdate({ product: tee, optionsChanged: false, stored, current: promo, variants: stored.slice(1) });
  assert.deepEqual(plan.derived, { quantity: 3, priceCents: 960, compareAtCents: 1200, endPromo: false });
}
// Premières variantes au prix de base pendant une réduction : elle reste.
{
  const plan = planVariantUpdate({
    product: tee,
    optionsChanged: false,
    stored: [],
    current: promo,
    variants: [{ optionColor: "Noir", optionSize: "M", priceCents: 1000, quantity: 2 }],
  });
  assert.deepEqual(plan.derived, { quantity: 2, endPromo: false });
}

// --- choix sur la fiche ---
const views: VariantView[] = [
  { optionColor: "Noir", optionSize: "M", variantKey: "noir|m", priceCents: 1000, compareAtCents: null, quantity: 0 },
  { optionColor: "Noir", optionSize: "XL", variantKey: "noir|xl", priceCents: 1400, compareAtCents: null, quantity: 3 },
  { optionColor: "Rouge", optionSize: "M", variantKey: "rouge|m", priceCents: 1200, compareAtCents: null, quantity: 0 },
];
assert.equal(findVariant(views, "noir", "XL")?.priceCents, 1400);
assert.equal(findVariant(views, "Rouge", "XL"), null);
assert.equal(findVariant([], "Noir", "M"), null);
assert.equal(firstVariant(views)?.variantKey, "noir|xl");
assert.equal(optionInStock(views, "Rouge", null), false);
assert.equal(optionInStock(views, "Noir", null), true);
assert.equal(optionInStock(views, "Noir", "M"), false);
assert.equal(optionInStock([], "Noir", "M"), true);

console.log("variants : tous les tests passent");
