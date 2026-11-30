/** Feature flags — commerce connectors stay off until App Review / Partner approval. */

function flag(name: string) {
  const raw = process.env[name]?.trim().toLowerCase();
  return raw === "1" || raw === "true" || raw === "yes";
}

export function shipConnectFlags() {
  return {
    metaCatalog: flag("SHIPCONNECT_META_CATALOG_ENABLED"),
    instagramBusiness: flag("SHIPCONNECT_INSTAGRAM_BUSINESS_ENABLED"),
    tiktokShop: flag("SHIPCONNECT_TIKTOK_SHOP_ENABLED"),
    googleMerchant: flag("SHIPCONNECT_GOOGLE_MERCHANT_ENABLED"),
  };
}

export function hasSocialLoginKeys() {
  return {
    google: Boolean(
      process.env.GOOGLE_CLIENT_ID?.trim() &&
        process.env.GOOGLE_CLIENT_SECRET?.trim(),
    ),
    facebook: Boolean(
      process.env.FACEBOOK_CLIENT_ID?.trim() &&
        process.env.FACEBOOK_CLIENT_SECRET?.trim(),
    ),
    tiktok: Boolean(
      process.env.TIKTOK_CLIENT_KEY?.trim() &&
        process.env.TIKTOK_CLIENT_SECRET?.trim(),
    ),
  };
}
