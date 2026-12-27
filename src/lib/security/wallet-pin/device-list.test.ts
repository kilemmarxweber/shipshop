import assert from "node:assert/strict";
import { groupDevices, type DeviceRow } from "./device-list";

const at = (day: number) => new Date(Date.UTC(2026, 11, day));
const row = (id: string, label: string, day: number, more: Partial<DeviceRow> = {}): DeviceRow => ({
  id,
  deviceHash: `h-${id}`,
  label,
  createdAt: at(day),
  lastSeenAt: at(day),
  lastAction: null,
  lastActionAt: null,
  revokedAt: null,
  ...more,
});

// Du plus récent au plus ancien, comme la requête.
const list = groupDevices(
  [
    row("a", "Galaxy A12", 20),
    row("b", "Chrome sur Windows", 18, { lastAction: "wallet.transfer", lastActionAt: at(18) }),
    row("c", "Galaxy A12", 15, { lastAction: "cart.checkout", lastActionAt: at(15) }),
    row("d", "Galaxy A12", 12),
    row("e", "Galaxy A12", 10, { revokedAt: at(11) }),
  ],
  "h-c",
);

// L'appareil en cours d'abord et seul, même s'il porte le même nom que d'autres.
assert.deepEqual(
  list.map((d) => [d.id, d.current]),
  [["c", true], ["a", false], ["b", false], ["e", false]],
);
// Le même nom n'est listé qu'une fois, avec la date la plus récente.
assert.equal(list[1].label, "Galaxy A12");
assert.equal(list[1].lastSeenAt.getTime(), at(20).getTime());
assert.equal(list[1].createdAt.getTime(), at(12).getTime());
// Un appareil retiré ne se mélange pas avec les actifs.
assert.ok(list[3].revokedAt);
assert.equal(groupDevices([], null).length, 0);

console.log("device-list : ok");
