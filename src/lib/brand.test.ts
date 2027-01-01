import assert from "node:assert/strict";
import { getAppName } from "./app-name";
import { currentBrand, currentBrandJson } from "./brand";
import { appDisplayName, wrapTextEmail } from "./email/email-layout";
import { getDefaultMailFrom } from "./email/smtp";
import { currentSmsSender, DEFAULT_INFOBIP_SENDER } from "./messaging/infobip-sms";
import { DEFAULT_TEMPLATES } from "./messaging/templates";

for (const old of ["Chip Shop", "ChipShop", "ShipShop", "Ship Shop", "SHIPSHOP", "Kwetu Shop", "KwetuShop", "KWETU SHOP"]) {
  assert.equal(currentBrand(old), "Kuetu Shop", old);
}
assert.equal(
  currentBrand("Confirmez la réception dans ShipShop pour clôturer la commande : {{tracking_url}}"),
  "Confirmez la réception dans Kuetu Shop pour clôturer la commande : {{tracking_url}}",
);
assert.equal(currentBrand("Bienvenue sur ShipShop.\nÀ bientôt"), "Bienvenue sur Kuetu Shop.\nÀ bientôt");
assert.equal(currentBrand("ShipShop SARL"), "Kuetu Shop SARL");
assert.equal(currentBrand("Kwetu Shop SARL"), "Kuetu Shop SARL");
assert.deepEqual(currentBrandJson([{ hint: "L’équipe Kwetu Shop pourra aider." }]), [{ hint: "L’équipe Kuetu Shop pourra aider." }]);
assert.equal(currentBrandJson(null), null);
assert.equal(currentBrand("Ton ShipDeal et tes ShipPoints (ShipPro)."), "Ton ShopDeal et tes ShopPoints (ShopPro).");

// Adresses, codes QR, identifiant Android, société et noms choisis par l'équipe ne changent pas.
for (const kept of [
  "https://chipshop.cd/orders",
  "https://shipshop.klambocore.com/orders",
  "ShipShop@klambocore.com",
  "com.kilemmarxweber.ShipShop",
  "SHIPSHOP-PARCEL:abc",
  "SHIPSHOP-TIX|v1|abc",
  "SHIPDEAL:abc:PRODUCT",
  "/api/shipdeals/token/abc",
  "Ma Boutique",
  "Kuetu Shop",
]) {
  assert.equal(currentBrand(kept), kept);
}

// L'expéditeur SMS reste celui qu'Infobip connaît ; un choix de l'équipe est gardé.
assert.equal(DEFAULT_INFOBIP_SENDER, "ShipShop");
assert.equal(currentSmsSender("ChipShop"), "ShipShop");
assert.equal(currentSmsSender("ShipShop"), "ShipShop");
assert.equal(currentSmsSender("KuetuShop"), "KuetuShop");

// Un serveur encore réglé sur l'ancien nom envoie sous le nouveau.
process.env.APP_NAME = "ShipShop";
process.env.NEXT_PUBLIC_APP_NAME = "ShipShop";
process.env.CONTACT_NAME = "ShipShop";
process.env.SMTP_USER = "contact@example.com";
assert.equal(getAppName(), "Kuetu Shop");
assert.equal(appDisplayName(), "Kuetu Shop");
assert.equal(getDefaultMailFrom(), "Kuetu Shop <contact@example.com>");
const mail = wrapTextEmail({
  title: "Ton code",
  text: "Kuetu Shop — code de réinitialisation\n\nBonjour Aline,\nTon code est : 123456",
  code: "123456",
});
assert.ok(!/ShipShop|shipshop-/.test(mail), "ancienne marque dans l'e-mail");
assert.ok(!mail.includes("Kuetu Shop — code"), "ligne de marque répétée sous le titre");
assert.match(mail, />Kuetu <\/span><span[^>]*>Shop<\/span>/);

for (const template of DEFAULT_TEMPLATES) {
  assert.equal(currentBrand(template.body), template.body, template.eventKey);
}
console.log("brand: ok");
