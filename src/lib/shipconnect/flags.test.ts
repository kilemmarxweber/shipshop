import assert from "node:assert/strict";
import { hasSocialLoginKeys, shipConnectFlags } from "@/lib/shipconnect/flags";

const prev = { ...process.env };

process.env.SHIPCONNECT_META_CATALOG_ENABLED = "0";
process.env.SHIPCONNECT_TIKTOK_SHOP_ENABLED = "false";
process.env.SHIPCONNECT_INSTAGRAM_BUSINESS_ENABLED = "1";
process.env.SHIPCONNECT_GOOGLE_MERCHANT_ENABLED = "yes";

const flags = shipConnectFlags();
assert.equal(flags.metaCatalog, false);
assert.equal(flags.tiktokShop, false);
assert.equal(flags.instagramBusiness, true);
assert.equal(flags.googleMerchant, true);

delete process.env.GOOGLE_CLIENT_ID;
delete process.env.GOOGLE_CLIENT_SECRET;
process.env.FACEBOOK_CLIENT_ID = "fb";
process.env.FACEBOOK_CLIENT_SECRET = "secret";
const keys = hasSocialLoginKeys();
assert.equal(keys.google, false);
assert.equal(keys.facebook, true);

Object.assign(process.env, prev);
console.log("shipconnect flags tests ok");
