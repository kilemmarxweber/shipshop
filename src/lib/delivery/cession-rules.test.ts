import assert from "node:assert/strict";
import { cessionDelayMs, isCessionDue, offerTtlMs } from "./cession-rules";

delete process.env.DELIVERY_CESSION_MINUTES;
delete process.env.DELIVERY_OFFER_MINUTES;
const now = new Date("2026-01-01T12:00:00Z");
const ago = (min: number) => new Date(now.getTime() - min * 60_000);
assert.equal(cessionDelayMs(), 3_600_000);
assert.equal(offerTtlMs(), 600_000);
assert.equal(isCessionDue(ago(59), now), false);
assert.equal(isCessionDue(ago(60), now), true);
process.env.DELIVERY_CESSION_MINUTES = "30";
assert.equal(isCessionDue(ago(30), now), true);
process.env.DELIVERY_CESSION_MINUTES = "n'importe";
assert.equal(cessionDelayMs(), 3_600_000);
console.log("cession-rules.test : OK");
