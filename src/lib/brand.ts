/** Nom public de la plateforme. */
export const BRAND = "ShipShop";

/**
 * Les bases créées avant le changement de nom gardent « Chip Shop » dans leurs
 * réglages d'envoi et leurs modèles de message, que le code ne réécrit jamais.
 * Corrigé à la lecture. Les adresses en minuscules (chipshop.cd) restent.
 */
export const currentBrand = (text: string) => text.replace(/\b(?:Chip ?Shop|CHIP ?SHOP)\b/g, BRAND);
