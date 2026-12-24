import assert from "node:assert/strict";

import { bestPartition, partitions, type GroupChoice } from "./mission-partition";

/** Évaluation écrite à la main : « 0,1 » → prix, retard, livreurs. */
const table = (rows: Record<string, [fee: number, delay: number, couriers: string[]]>) => (group: number[]): GroupChoice | null => {
  const row = rows[[...group].sort().join(",")];
  return row ? { feeUsdCents: row[0], delayMin: row[1], durationMin: 30 + row[1], couriers: row[2] } : null;
};
const shape = (result: ReturnType<typeof bestPartition>) => result.map((row) => [...row.group].sort().join(",")).sort();

assert.equal(partitions([0, 1, 2]).length, 5);

const solo = { "0": [300, 0, ["a", "b"]], "1": [300, 0, ["a", "b"]] } as const;
const rows = (both: [number, number, string[]]) =>
  table({ ...(solo as unknown as Record<string, [number, number, string[]]>), "0,1": both });

// Groupé moins cher et peu de retard : une seule mission.
assert.deepEqual(shape(bestPartition(2, rows([400, 10, ["a"]]), 30)), ["0,1"]);
// Trop de retard : deux missions, même si c'est plus cher.
const split = bestPartition(2, rows([400, 45, ["a"]]), 30);
assert.deepEqual(shape(split), ["0", "1"]);
assert.notEqual(split[0]!.courier, split[1]!.courier, "deux missions, deux livreurs");
// Un seul livreur disponible : la tournée, malgré le retard.
assert.deepEqual(
  shape(bestPartition(2, table({ "0": [300, 0, ["a"]], "1": [300, 0, ["a"]], "0,1": [400, 45, ["a"]] }), 30)),
  ["0,1"],
);
// Aucun livreur : les achats restent possibles, sans affectation.
const none = bestPartition(2, table({ "0": [300, 0, []], "1": [300, 0, []] }), 30);
assert.deepEqual(none.map((row) => row.courier), [null, null]);

// La société la mieux placée n'a qu'un livreur : la seconde course va à une autre, à son prix.
const shared = bestPartition(
  2,
  (group) =>
    group.length === 2
      ? { feeUsdCents: 400, delayMin: 45, durationMin: 75, couriers: ["a"] }
      : { feeUsdCents: 300, delayMin: 0, durationMin: 30, couriers: ["a"], others: [{ feeUsdCents: 350, couriers: ["b"] }] },
  30,
);
assert.deepEqual(shape(shared), ["0", "1"]);
assert.deepEqual(shared.map((row) => row.courier).sort(), ["a", "b"]);
assert.equal(shared.reduce((sum, row) => sum + row.feeUsdCents, 0), 650);

console.log("mission-partition: ok");
