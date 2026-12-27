import assert from "node:assert/strict";
import { canMoveComplaint, delayLevel, indicators, type AssignmentRow } from "./rules";

const now = new Date("2026-12-26T12:00:00Z");
const at = (minutes: number) => new Date(now.getTime() + minutes * 60_000);
const row = (patch: Partial<AssignmentRow>): AssignmentRow => ({
  orderId: "o", courierId: "c", companyId: "s", acceptedAt: null, pickedUpAt: null,
  deliveredAt: null, failedAt: null, endReason: null, dueAt: null, ...patch,
});

const result = indicators(
  [
    row({ pickedUpAt: at(-90), deliveredAt: at(-40), dueAt: at(-30), endReason: "DELIVERED" }),
    row({ pickedUpAt: at(-200), deliveredAt: at(-10), dueAt: at(-100), endReason: "DELIVERED" }),
    row({ pickedUpAt: at(-90), deliveredAt: at(-5), endReason: "DELIVERED" }), // sans échéance
    row({ endReason: "CANCELLED", dueAt: at(-300) }),
    row({ endReason: "REASSIGNED" }),
    row({ pickedUpAt: at(-60), dueAt: at(-20) }),
  ],
  60,
  now,
);
assert.equal(result.assigned, 6);
assert.equal(result.delivered, 3);
assert.equal(result.timed, 2, "sans échéance : hors ponctualité");
assert.equal(result.onTimeRate, 50);
assert.equal(result.avgLateMinutes, 90);
assert.equal(result.majorLate, 1);
assert.equal(result.cancelled, 1);
assert.equal(result.withdrawn, 1);
assert.equal(result.pickedNotDelivered, 1);
assert.equal(result.lateOpen, 1, "une course annulée n'est pas en retard");
assert.equal(indicators([], 60, now).onTimeRate, null);

assert.equal(delayLevel(at(-14), now, 15, 60), 0);
assert.equal(delayLevel(at(-15), now, 15, 60), 1);
assert.equal(delayLevel(at(-60), now, 15, 60), 2);

assert.ok(canMoveComplaint("NEW", "ANALYSIS"));
assert.ok(canMoveComplaint("RESOLVED", "ANALYSIS"));
assert.ok(!canMoveComplaint("RESOLVED", "REJECTED"));
assert.ok(!canMoveComplaint("ANALYSIS", "NEW"));

console.log("supervision rules ok");
