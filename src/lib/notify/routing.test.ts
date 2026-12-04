import assert from "node:assert/strict";
import { androidChannel, categoryAllowed, DEFAULT_PREFERENCES } from "./rules";
import { categoryFromHref, messagePreview, priorityForCategory } from "./routing";

// Chaque lien envoyé par le serveur tombe dans la bonne catégorie / le bon canal.
const cases: [string, string, string][] = [
  ["/orders/abc", "orders", "orders"],
  ["/shops/orders", "orders", "orders"],
  ["/shops/shipdeals", "messages", "messages"],
  ["/deal/tok_1", "messages", "messages"],
  ["/messages/c1", "messages", "messages"],
  ["/wanted/w1", "messages", "messages"],
  ["/courier", "delivery", "delivery"],
  ["/live/l1", "shops", "shops"],
  ["/events/e1", "shops", "shops"],
  ["/shop/ma-boutique", "shops", "shops"],
  ["/product/p1", "recommendations", "promotions"],
  ["/tickets", "orders", "orders"],
  ["/auth/forgot-password", "security", "security"],
];
for (const [href, category, channel] of cases) {
  assert.equal(categoryFromHref(href), category, href);
  assert.equal(androidChannel(categoryFromHref(href)), channel, href);
}
assert.equal(categoryFromHref(null), "orders");
assert.equal(categoryFromHref("/orders?tab=1"), "orders");

// La sécurité part toujours, même si tout est coupé, et sans attendre.
assert.equal(priorityForCategory("security"), "critical");
assert.equal(
  categoryAllowed("security", { ...DEFAULT_PREFERENCES, messages: false, orders: false }),
  true,
);
assert.equal(priorityForCategory("messages"), "high");
assert.equal(priorityForCategory("shops"), "normal");

// Aperçu de message
assert.equal(messagePreview("  Bonjour\n\n  ça va ? "), "Bonjour ça va ?");
assert.equal(messagePreview("   "), "Nouveau message");
const long = messagePreview("a".repeat(400));
assert.equal(long.length, 140);
assert.ok(long.endsWith("…"));

console.log("notify/routing.test.ts OK");
