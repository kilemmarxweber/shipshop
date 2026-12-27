import assert from "node:assert/strict";
import {
  DEFAULT_PREFERENCES,
  androidChannel,
  categoryAllowed,
  decide,
  isSilentPush,
  pullDecision,
  pushSound,
  quietUntil,
  retryDelayMs,
} from "./rules";
import { selectPullBatch } from "./pull-batch";
import { isPullToken } from "./pull-token";
import {
  ORDER_NOTICES,
  cancelReasonLabel,
  lossLabel,
  renderOrderNotice,
} from "./order-notice-text";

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

// Interrupteur général : tout est coupé, sauf la sécurité
{
  const off = { ...prefs, enabled: false };
  for (const category of ["messages", "orders", "delivery", "shops", "promotions", "inconnue"]) {
    assert.equal(categoryAllowed(category, off), false, category);
  }
  assert.equal(categoryAllowed("security", off), true);
}

// Son et vibration : canal Android dédié à chaque réglage
{
  assert.equal(androidChannel("messages"), "messages_v2");
  assert.equal(androidChannel("messages", { sound: true, vibration: false }), "messages_v2_snd");
  assert.equal(androidChannel("orders", { sound: false, vibration: true }), "orders_v2_vib");
  assert.equal(androidChannel("orders", { sound: false, vibration: false }), "orders_v2_off");
  assert.equal(androidChannel("delivery", { silent: true }), "delivery_v2_off");
  assert.equal(pushSound("critical", false, false), null);
  assert.equal(pushSound("high", false), "default");
  assert.equal(isSilentPush("high", true), true);
  assert.equal(isSilentPush("critical", true), false);
}

// Retrait par un téléphone sans jeton push
{
  const base = { category: "orders", priority: "high", prefs, now: noon };
  assert.equal(pullDecision(base), "show");
  assert.equal(pullDecision({ ...base, alreadyRead: true }), "drop");
  assert.equal(
    pullDecision({ ...base, expiresAt: new Date(noon.getTime() - 1) }),
    "drop",
  );
  assert.equal(pullDecision({ ...base, prefs: { ...prefs, orders: false } }), "drop");
  const quiet = { ...prefs, quietStart: "22:00", quietEnd: "07:00" };
  assert.equal(
    pullDecision({ category: "shops", priority: "normal", prefs: quiet, now: lateEvening }),
    "wait",
  );
  assert.equal(pullDecision({ ...base, prefs: quiet, now: lateEvening }), "show");
  assert.equal(isPullToken("pull:3f0b7c1e-5a55-4c1e-9d7e-0a1b2c3d4e5f"), true);
  assert.equal(isPullToken("ExponentPushToken[abcdefghijk]"), false);
  assert.equal(isPullToken("pull:x"), false);
}

// Lot remis : une alerte par conversation, l'important d'abord, plafonné
{
  const row = (deliveryId: string, groupKey: string | null, priority: string, createdAt: number) => ({
    deliveryId,
    groupKey,
    priority,
    createdAt,
  });
  const batch = selectPullBatch([
    row("m1", "conv-1", "high", 1),
    row("m2", "conv-1", "high", 2),
    row("m3", "conv-1", "high", 3),
    row("o1", "order-1", "high", 4),
  ]);
  assert.deepEqual(
    batch.show.map(({ row: r, count }) => [r.deliveryId, count]),
    [["m3", 3], ["o1", 1]],
  );
  assert.deepEqual(batch.drop.sort(), ["m1", "m2"]);
  assert.equal(batch.hasMore, false);

  const many = selectPullBatch(
    [
      row("p1", null, "normal", 100),
      row("h1", null, "high", 1),
      row("h2", null, "high", 2),
      row("h3", null, "critical", 3),
    ],
    2,
  );
  assert.deepEqual(many.show.map(({ row: r }) => r.deliveryId), ["h2", "h3"]);
  assert.deepEqual(many.drop, ["p1"]);
  assert.equal(many.hasMore, true);
}

// Textes de commande : complets dans les trois langues, sans variable oubliée
{
  for (const locale of ["fr", "en", "pt"] as const) {
    for (const key of ORDER_NOTICES) {
      const text = renderOrderNotice(
        key,
        { product: "Sac", shop: "Mode K", courier: "Jean", reason: "motif", count: 2 },
        locale,
      );
      assert.ok(text.title && text.body, `${locale}/${key}`);
      assert.doesNotMatch(text.title + text.body, /[{}]|undefined/, `${locale}/${key}`);
    }
    assert.ok(cancelReasonLabel("OTHER", locale));
    assert.notEqual(lossLabel("LOST", locale), lossLabel("DAMAGED", locale));
  }
}

console.log("rules.test.ts OK");
