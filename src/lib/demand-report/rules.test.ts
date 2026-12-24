/**
 * Rapport de la demande — tests purs (sans base).
 *   node --import tsx src/lib/demand-report/rules.test.ts
 */
import assert from "node:assert/strict";
import {
  boostOutcome,
  campaignResult,
  categoryDemand,
  emptyCounts,
  goalPct,
  summarizeProducts,
  timeState,
  topProducts,
  unitPrice,
  type ProductCounts,
} from "./rules";

const now = new Date(Date.UTC(2026, 11, 23, 12));
const days = (n: number) => new Date(now.getTime() + n * 86_400_000);

function p(id: string, patch: Partial<ProductCounts> = {}): ProductCounts {
  return { ...emptyCounts(id), ...patch };
}

let passed = 0;
function test(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`ok - ${name}`);
}

test("classements : chaque top entre, sans doublon, ni produit à 0", () => {
  const rows = [
    p("aime", { likes: 50 }),
    p("commande", { normalUnits: 9, normalOrders: 9 }),
    p("deal", { dealUnits: 4, deals: 2 }),
    p("recu", { normalUnits: 2, normalBoughtUnits: 2 }),
    p("rien"),
  ];
  const ids = topProducts(rows, 1).map((r) => r.productId);
  assert.deepEqual(new Set(ids), new Set(["aime", "commande", "deal", "recu"]));
  assert.equal(ids.length, 4);
  assert.ok(!ids.includes("rien"));
  // Tri par unités commandées (normal + ShipDeal), puis likes.
  assert.deepEqual(ids, ["commande", "deal", "recu", "aime"]);
});

test("classements : limite par mesure", () => {
  const rows = Array.from({ length: 40 }, (_, i) => p(`l${i}`, { likes: i + 1 }));
  const top = topProducts(rows, 25);
  assert.equal(top.length, 25);
  assert.ok(top.some((r) => r.productId === "l39"));
  assert.ok(!top.some((r) => r.productId === "l0"));
});

test("prix unitaire moyen", () => {
  assert.equal(unitPrice(3000, 3), 1000);
  assert.equal(unitPrice(1000, 3), 333);
  assert.equal(unitPrice(500, 0), null);
});

test("résumé : devises séparées, part ShipDeal, aimés non commandés", () => {
  const s = summarizeProducts([
    { ...p("a", { likes: 3, normalOrders: 2, normalUnits: 3, normalCents: 3000, normalBoughtUnits: 1 }), currency: "USD" },
    { ...p("b", { likes: 5 }), currency: "USD" },
    { ...p("c", { deals: 2, dealUnits: 1, dealCents: 900, dealDiscountPct: 10 }), currency: "CDF" },
    { ...p("d", { deals: 1, dealUnits: 1, dealCents: 800, dealDiscountPct: 40 }), currency: "USD" },
  ]);
  assert.equal(s.likes, 8);
  assert.equal(s.normalUnits, 3);
  assert.equal(s.dealUnits, 2);
  assert.equal(s.dealSharePct, 40);
  assert.equal(s.likedNotOrdered, 1);
  // Remise moyenne pondérée par le nombre d'offres : (10×2 + 40×1) / 3 = 20.
  assert.equal(s.dealDiscountPct, 20);
  assert.deepEqual(s.money, [
    { currency: "USD", normalCents: 3000, dealCents: 800 },
    { currency: "CDF", normalCents: 0, dealCents: 900 },
  ]);
});

test("résumé vide", () => {
  const s = summarizeProducts([]);
  assert.equal(s.dealSharePct, 0);
  assert.equal(s.dealDiscountPct, null);
  assert.deepEqual(s.money, []);
});

test("catégories : commandes puis likes, vides écartées", () => {
  const cats = categoryDemand([
    { ...p("a", { likes: 9 }), category: "Mode" },
    { ...p("b", { normalUnits: 2, dealUnits: 1 }), category: "Tech" },
    { ...p("c", { likes: 1 }), category: "Mode" },
    { ...p("d"), category: "Maison" },
    { ...p("e", { likes: 2 }), category: "  " },
  ]);
  assert.deepEqual(cats, [
    { category: "Tech", likes: 0, ordered: 3, dealUnits: 1 },
    { category: "Mode", likes: 10, ordered: 0, dealUnits: 0 },
    { category: "Autre", likes: 2, ordered: 0, dealUnits: 0 },
  ]);
});

test("boost : atteint dès que les impressions couvrent l'objectif", () => {
  const base = { impressions: 0, goal: 1000, status: "ACTIVE", endsAt: days(3) };
  assert.equal(boostOutcome({ ...base, impressions: 1000 }, now), "reached");
  assert.equal(boostOutcome({ ...base, impressions: 1000, status: "COMPLETED", endsAt: days(-1) }, now), "reached");
  assert.equal(boostOutcome({ ...base, impressions: 400 }, now), "running");
  assert.equal(boostOutcome({ ...base, impressions: 400, status: "PAUSED" }, now), "running");
  assert.equal(boostOutcome({ ...base, impressions: 400, endsAt: days(-1) }, now), "missed");
  assert.equal(boostOutcome({ ...base, impressions: 400, status: "COMPLETED" }, now), "missed");
  assert.equal(boostOutcome({ ...base, impressions: 400, status: "SUSPENDED" }, now), "suspended");
});

test("progression plafonnée à 100 %", () => {
  assert.equal(goalPct(250, 1000), 25);
  assert.equal(goalPct(5000, 1000), 100);
  assert.equal(goalPct(10, 0), 0);
});

test("pub : la mesure suit l'objectif, sans cible inventée", () => {
  const stats = { impressions: 2000, clicks: 100, conversions: 5 };
  assert.deepEqual(campaignResult({ objective: "DISCOVERY", ...stats }), {
    objective: "DISCOVERY",
    main: 2000,
    ctrPct: 5,
    conversionPct: 5,
  });
  assert.equal(campaignResult({ objective: "ENGAGEMENT", ...stats }).main, 100);
  assert.equal(campaignResult({ objective: "CONVERSION", ...stats }).main, 5);
  assert.equal(campaignResult({ objective: "BIZARRE", ...stats }).objective, "DISCOVERY");
  assert.equal(campaignResult({ objective: "DISCOVERY", impressions: 0, clicks: 0, conversions: 0 }).ctrPct, 0);
});

test("état dans le temps", () => {
  assert.equal(timeState(days(1), days(2), now), "upcoming");
  assert.equal(timeState(days(-2), days(-1), now), "ended");
  assert.equal(timeState(days(-1), days(1), now), "running");
  assert.equal(timeState(null, null, now), "running");
});

console.log(`\n${passed} tests OK`);
