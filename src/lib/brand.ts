/** Nom public de la plateforme. */
export const BRAND = "Kwetu Shop";

/**
 * Anciens noms (« Chip Shop », puis « ShipShop ») encore écrits en base, dans
 * Sanity ou dans les variables du serveur, que le code ne réécrit jamais.
 * Restent tels quels : les adresses (chipshop.cd, ShipShop@…), les codes QR
 * (SHIPSHOP-PARCEL) et la société ShipShop SARL.
 */
const OLD_NAMES =
  /(?<![\w@./-])(?:(?:Chip|Ship) ?Shop|(?:CHIP|SHIP) ?SHOP)(?![\w@/-]|\.\w|\s+SARL\b)/g;

/** Texte enregistré avant le changement de nom : corrigé à la lecture. */
export const currentBrand = (text: string) => text.replace(OLD_NAMES, BRAND);
