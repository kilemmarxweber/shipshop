import assert from "node:assert/strict";
import { androidChannel, categoryAllowed, DEFAULT_PREFERENCES } from "./rules";
import { categoryFromHref, messagePreview, priorityForCategory, pushImageUrl } from "./routing";
import { DELIVERY_EVENTS, formatDistance, formatEta, incidentLabel, renderDeliveryMessage } from "../delivery/messages";
import { dictionaries } from "../i18n/dictionaries";
import { renderNotice } from "./notice-text";

// Chaque lien envoyé par le serveur tombe dans la bonne catégorie / le bon canal.
const cases: [string, string, string][] = [
  ["/orders/abc", "orders", "orders"],
  ["/shops/orders", "orders", "orders"],
  ["/shops/shipments?id=s1", "orders", "orders"],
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
  assert.equal(androidChannel(categoryFromHref(href)), `${channel}_v2`, href);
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

assert.equal(messagePreview("", dictionaries.en.push.newMessage), "New message");

// Langues : chaque alerte de livraison existe en fr / en / pt, sans {variable} restante.
const vars = { courier: "Jean", product: "Robe", shop: "Wax", eta: "5 min", distance: "1 km", reason: "x" };
for (const locale of ["fr", "en", "pt"]) {
  for (const type of DELIVERY_EVENTS) {
    const m = renderDeliveryMessage(type, vars, locale);
    assert.ok(m.title && m.body, `${locale} ${type}`);
    assert.ok(!/[{}]/.test(m.title + m.body), `${locale} ${type} variable non remplacée`);
  }
  for (const key of Object.keys(dictionaries.fr.push)) {
    assert.ok((dictionaries as Record<string, { push: Record<string, string> }>)[locale].push[key], `push.${key} ${locale}`);
  }
}
assert.equal(renderDeliveryMessage("DELIVERY_STARTED", vars, "en").title, "Your parcel is on the way");
assert.equal(renderDeliveryMessage("DELIVERY_STARTED", vars, "pt-PT").title, "A sua encomenda está a caminho");
assert.equal(renderDeliveryMessage("DELIVERY_STARTED", vars, "de").title, "Votre colis est en route");
assert.equal(formatEta(null, "en"), "a few minutes");
assert.equal(formatDistance(1500, "en"), "1.5 km");
assert.equal(formatDistance(1500, "fr"), "1,5 km");
assert.equal(incidentLabel("CUSTOMER_ABSENT", "pt"), "cliente ausente");

// Cloche / push serveur : mêmes clés et mêmes {variables} en fr / en / pt.
const varsOf = (t: string) => (t.match(/\{\w+\}/g) ?? []).sort().join();
for (const locale of ["en", "pt"] as const) {
  for (const [key, fr] of Object.entries(dictionaries.fr.notices)) {
    const v = (dictionaries[locale].notices as Record<string, string>)[key];
    assert.ok(v?.trim(), `notices.${key} ${locale}`);
    assert.equal(varsOf(v), varsOf(fr), `notices.${key} ${locale} variables`);
  }
}
const invite = { title: "liveInviteTitle", body: "liveInviteBody", vars: { name: null }, fallbacks: { name: "hostFallback" } } as const;
assert.equal(renderNotice("fr", invite).body, "Le diffuseur vous invite à monter au live — acceptez dans la room.");
assert.equal(renderNotice("en", invite).title, "Stage invitation");
assert.equal(renderNotice("pt", { title: "shipdealPaidTitle", body: "shipdealPaidBody", vars: { money: "10 $" } }).body, "Pagamento confirmado · 10 $");

console.log("notify/routing.test.ts OK");

// Photo de notification : https absolue seulement, sinon pas de photo.
const BASE = "https://shipshop.example.com";
assert.equal(pushImageUrl("https://cdn.x/a.jpg", BASE), "https://cdn.x/a.jpg");
assert.equal(pushImageUrl("/uploads/a.jpg", BASE), `${BASE}/uploads/a.jpg`);
assert.equal(pushImageUrl("/uploads/a.jpg", `${BASE}/`), `${BASE}/uploads/a.jpg`);
assert.equal(pushImageUrl("http://cdn.x/a.jpg", BASE), null);
assert.equal(pushImageUrl("data:image/png;base64,xx", BASE), null);
assert.equal(pushImageUrl("", BASE), null);
assert.equal(pushImageUrl(null, BASE), null);
assert.equal(pushImageUrl("/uploads/a.jpg", "http://localhost:3000"), null);
console.log("notify/pushImageUrl OK");
