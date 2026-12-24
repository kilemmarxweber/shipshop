import assert from "node:assert/strict";
import { ratePct, settlementStatus } from "./settlement";

const open = { orderStatus: "PAID", released: false };
assert.equal(settlementStatus(open), "pending");
assert.equal(settlementStatus({ orderStatus: "PICKED_UP", released: true }), "available");
assert.equal(settlementStatus({ orderStatus: "CANCELLED", released: false }), "refunded");
assert.equal(settlementStatus({ orderStatus: "REFUNDED", released: false }), "refunded");
assert.equal(settlementStatus({ orderStatus: "PICKED_UP", released: true, refundStatus: "PENDING_FUNDS" }), "adjusting");
assert.equal(settlementStatus({ orderStatus: "PICKED_UP", released: true, refundStatus: "REFUNDED" }), "refunded");
assert.equal(ratePct(500), "5 %");
assert.equal(ratePct(450).replace(/\s/g, " "), "4,5 %");

console.log("settlement: ok");
