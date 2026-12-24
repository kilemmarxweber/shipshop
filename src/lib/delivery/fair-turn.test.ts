import assert from "node:assert/strict";

import { rankByTurn, type Turn } from "./fair-turn";

const row = (id: string, over: Partial<Turn> = {}) => ({
  id,
  ownShop: false,
  covers: true,
  reason: "FREE" as const,
  activeOrders: 0,
  pickupKm: 1,
  recentJobs: 0,
  lastJobAt: 0,
  ...over,
});
const order = (rows: ReturnType<typeof row>[]) => rankByTurn(rows, 3).map((entry) => entry.row.id);

// À distance comparable : celui qui a eu le moins de courses, puis attendu le plus.
assert.deepEqual(order([row("a", { recentJobs: 2 }), row("b", { recentJobs: 1, pickupKm: 3 })]), ["b", "a"]);
assert.deepEqual(order([row("a", { lastJobAt: 200 }), row("b", { lastJobAt: 100 })]), ["b", "a"]);
// Trop loin : pas de tour, même sans aucune course.
assert.deepEqual(order([row("a", { recentJobs: 9 }), row("b", { pickupKm: 12 })]), ["a", "b"]);
// La zone passe avant la distance ; un livreur libre avant un occupé.
assert.deepEqual(order([row("a", { covers: false }), row("b", { pickupKm: 12, recentJobs: 5 })]), ["b", "a"]);
assert.deepEqual(
  order([row("a", { reason: "NEAREST_BUSY", activeOrders: 1 }), row("b", { covers: false })]),
  ["b", "a"],
);
// Un libre trop loin n'évince pas les proches déjà en route vers la même commune.
assert.deepEqual(
  order([row("a", { pickupKm: 22 }), row("b", { reason: "SAME_AREA", activeOrders: 1 })]),
  ["b", "a"],
);
// Ex aequo : la société la moins chère peut alors être préférée.
assert.deepEqual(rankByTurn([row("a"), row("b"), row("c", { recentJobs: 1 })], 3).map((e) => e.sameTurn), [true, true, false]);

console.log("fair-turn: ok");
