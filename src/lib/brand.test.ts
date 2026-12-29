import assert from "node:assert/strict";
import { getAppName } from "./app-name";
import { currentBrand } from "./brand";
import { appDisplayName, wrapTextEmail } from "./email/email-layout";
import { getDefaultMailFrom } from "./email/smtp";
import { currentSmsSender, DEFAULT_INFOBIP_SENDER } from "./messaging/infobip-sms";
import { DEFAULT_TEMPLATES } from "./messaging/templates";

for (const old of ["Chip Shop", "ChipShop", "ShipShop", "Ship Shop", "SHIPSHOP"]) {
  assert.equal(currentBrand(old), "Kwetu Shop", old);
}
assert.equal(
  currentBrand("Confirmez la réception dans ShipShop pour clôturer la commande : {{tracking_url}}"),
  "Confirmez la réception dans Kwetu Shop pour clôturer la commande : {{tracking_url}}",
);
assert.equal(currentBrand("Bienvenue sur ShipShop.\nÀ bientôt"), "Bienvenue sur Kwetu Shop.\nÀ bientôt");
assert.equal(currentBrand("ShipShop SARL"), "Kwetu Shop SARL");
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
  "Kwetu Shop",
]) {
  assert.equal(currentBrand(kept), kept);
}

// L'expéditeur SMS reste celui qu'Infobip connaît ; un choix de l'équipe est gardé.
assert.equal(DEFAULT_INFOBIP_SENDER, "ShipShop");
assert.equal(currentSmsSender("ChipShop"), "ShipShop");
assert.equal(currentSmsSender("ShipShop"), "ShipShop");
assert.equal(currentSmsSender("KwetuShop"), "KwetuShop");

// Un serveur encore réglé sur l'ancien nom envoie sous le nouveau.
process.env.APP_NAME = "ShipShop";
process.env.NEXT_PUBLIC_APP_NAME = "ShipShop";
process.env.CONTACT_NAME = "ShipShop";
process.env.SMTP_USER = "contact@example.com";
assert.equal(getAppName(), "Kwetu Shop");
assert.equal(appDisplayName(), "Kwetu Shop");
assert.equal(getDefaultMailFrom(), "Kwetu Shop <contact@example.com>");
const mail = wrapTextEmail({
  title: "Ton code",
  text: "Kwetu Shop — code de réinitialisation\n\nBonjour Aline,\nTon code est : 123456",
  code: "123456",
});
assert.ok(!/ShipShop|shipshop-/.test(mail), "ancienne marque dans l'e-mail");
assert.ok(!mail.includes("Kwetu Shop — code"), "ligne de marque répétée sous le titre");
assert.match(mail, />Kwetu <\/span><span[^>]*>Shop<\/span>/);

for (const template of DEFAULT_TEMPLATES) {
  assert.equal(currentBrand(template.body), template.body, template.eventKey);
}
console.log("brand: ok");
