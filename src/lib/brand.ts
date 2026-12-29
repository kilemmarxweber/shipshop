/** Nom public de la plateforme. */
export const BRAND = "Kwetu Shop";

/**
 * Anciens noms (« Chip Shop », puis « ShipShop ») encore écrits en base, dans
 * Sanity ou dans les variables du serveur, que le code ne réécrit jamais.
 * Restent tels quels : les adresses (chipshop.cd, ShipShop@…) et les codes QR
 * (SHIPSHOP-PARCEL).
 */
const OLD_NAMES =
  /(?<![\w@./-])(?:(?:Chip|Ship) ?Shop|(?:CHIP|SHIP) ?SHOP)(?![\w@/-]|\.\w)/g;

/** Services « Ship… » devenus « Shop… » (ShipDeal → ShopDeal). Les valeurs en majuscules restent. */
const OLD_SERVICES =
  /(?<![\w@./-])Ship(?=(?:Deal|Boost|Cash|Points?|Pro|Rewards?|Creator|Needs|Wallet|Delivery|Connect)s?(?![\w@/-]|\.\w))/g;

/** Texte enregistré avant le changement de nom : corrigé à la lecture. */
export const currentBrand = (text: string) =>
  text.replace(OLD_NAMES, BRAND).replace(OLD_SERVICES, "Shop");
