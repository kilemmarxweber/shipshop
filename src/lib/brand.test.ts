import assert from "node:assert/strict";
import { currentBrand } from "./brand";
import { DEFAULT_INFOBIP_SENDER } from "./messaging/infobip-sms";
import { DEFAULT_TEMPLATES } from "./messaging/templates";

assert.equal(currentBrand("Chip Shop"), "ShipShop");
assert.equal(currentBrand("ChipShop"), "ShipShop");
assert.equal(
  currentBrand("Confirmez la réception dans Chip Shop pour clôturer la commande : {{tracking_url}}"),
  "Confirmez la réception dans ShipShop pour clôturer la commande : {{tracking_url}}",
);
// Une adresse ou un nom choisi par l'équipe ne change pas.
assert.equal(currentBrand("https://chipshop.cd/orders"), "https://chipshop.cd/orders");
assert.equal(currentBrand("Ma Boutique"), "Ma Boutique");

assert.equal(DEFAULT_INFOBIP_SENDER, "ShipShop");
for (const template of DEFAULT_TEMPLATES) {
  assert.equal(currentBrand(template.body), template.body, template.eventKey);
}
console.log("brand: ok");
