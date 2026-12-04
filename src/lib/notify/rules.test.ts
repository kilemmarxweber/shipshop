import assert from "node:assert/strict";
import {
  DEFAULT_PREFERENCES,
  categoryAllowed,
  decide,
  quietUntil,
  retryDelayMs,
} from "./rules";

const prefs = { ...DEFAULT_PREFERENCES };
// 2 déc. 2026 22:30 à Kinshasa (UTC+1) = 21:30 UTC
const lateEvening = new Date(Date.UTC(2026, 11, 2, 21, 30));
const noon = new Date(Date.UTC(2026, 11, 2, 11, 0));

// Catégories
{
  assert.equal(categoryAllowed("security", { ...prefs, messages: false }), true);
  assert.equal(categoryAllowed("messages", { ...prefs, messages: false }), false);
  // Sponsorisé : opt-in explicite, et coupé si les promotions sont coupées
  assert.equal(categoryAllowed("sponsored", prefs), false);
  assert.equal(categoryAllowed("sponsored", { ...prefs, sponsored: true }), true);
  assert.equal(
    categoryAllowed("sponsored", { ...prefs, sponsored: true, promotions: false }),
    false,
  );
}

// Heures silencieuses 22:00 → 07:00 (passe minuit)
{
  const quiet = { ...prefs, quietStart: "22:00", quietEnd: "07:00" };
  const until = quietUntil(lateEvening, quiet);
  assert.ok(until);
  // 07:00 Kinshasa = 06:00 UTC le lendemain
  assert.equal(until?.toISOString(), "2026-12-03T06:00:00.000Z");
  assert.equal(quietUntil(noon, quiet), null);
  assert.equal(quietUntil(lateEvening, prefs), null);
}

// Décisions
{
  const quiet = { ...prefs, quietStart: "22:00", quietEnd: "07:00" };
  assert.equal(
    decide({ category: "shops", priority: "normal", prefs: quiet, sentToday: 0, now: lateEvening })
      .action,
    "defer",
  );
  // Livreur arrivé : critique, passe pendant les heures silencieuses
  assert.equal(
    decide({ category: "delivery", priority: "critical", prefs: quiet, sentToday: 0, now: lateEvening })
      .action,
    "send",
  );
  // Limite quotidienne : ne bloque pas les messages prioritaires
  assert.deepEqual(
    decide({ category: "promotions", priority: "low", prefs, sentToday: 8, now: noon }),
    { action: "skip", reason: "daily_limit" },
  );
  assert.equal(
    decide({ category: "messages", priority: "high", prefs, sentToday: 50, now: noon }).action,
    "send",
  );
  assert.deepEqual(
    decide({
      category: "delivery",
      priority: "high",
      prefs: { ...prefs, delivery: false },
      sentToday: 0,
      now: noon,
    }),
    { action: "skip", reason: "category_disabled" },
  );
  assert.deepEqual(
    decide({
      category: "delivery",
      priority: "high",
      prefs,
      sentToday: 0,
      now: noon,
      expiresAt: new Date(noon.getTime() - 1),
    }),
    { action: "skip", reason: "expired" },
  );
}

// Backoff
{
  assert.equal(retryDelayMs(1), 30_000);
  assert.equal(retryDelayMs(5), 21_600_000);
  assert.equal(retryDelayMs(9), 21_600_000);
}

console.log("rules.test.ts OK");
