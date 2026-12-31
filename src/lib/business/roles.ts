/**
 * Rôles par boutique (phase 4). Un compte peut être propriétaire d'une
 * boutique et équipier d'une autre : le rôle se lit toujours pour UNE boutique.
 *
 * Le propriétaire (`Shop.ownerUserId`) n'est jamais un rôle attribuable : lui
 * seul touche à l'argent (portefeuille, retraits, ShipBoost payant, ShopPro),
 * aux réglages de la boutique, à ShipDeal et aux expéditions.
 *
 * Fichier pur, partagé par l'API et les tests.
 */

export const SHOP_ROLES = [
  "ADMIN",
  "MANAGER",
  "PRODUCT_MANAGER",
  "STOCK_MANAGER",
  "ORDER_MANAGER",
  "VIEWER",
] as const;
export type ShopRole = (typeof SHOP_ROLES)[number];
/** Rôle effectif : OWNER = propriétaire, PLATFORM = équipe Kwetu Shop. */
export type ShopActorRole = ShopRole | "OWNER" | "PLATFORM";

export const SHOP_PERMISSIONS = [
  /** Argent, réglages, ShipDeal, expéditions : propriétaire seulement. */
  "owner",
  "team.manage",
  /** Voir tous les articles (brouillons, archivés, références). */
  "catalog.read",
  /** Créer, modifier, supprimer un article (tous les champs). */
  "catalog.write",
  /** Changer le stock (et seulement le stock). */
  "stock.write",
  "promo.manage",
  "orders.read",
  /** Préparer, remettre, livreur, étiquettes, problèmes signalés. */
  "orders.manage",
  /** Annuler une commande (le client est remboursé). */
  "orders.cancel",
  /** Commissions et montants versés sur une commande. */
  "sales.read",
] as const;
export type ShopPermission = (typeof SHOP_PERMISSIONS)[number];

const GRID: Record<ShopRole, readonly ShopPermission[]> = {
  ADMIN: [
    "team.manage",
    "catalog.read",
    "catalog.write",
    "stock.write",
    "promo.manage",
    "orders.read",
    "orders.manage",
    "orders.cancel",
    "sales.read",
  ],
  MANAGER: [
    "catalog.read",
    "catalog.write",
    "stock.write",
    "promo.manage",
    "orders.read",
    "orders.manage",
    "orders.cancel",
    "sales.read",
  ],
  PRODUCT_MANAGER: ["catalog.read", "catalog.write", "stock.write"],
  STOCK_MANAGER: ["catalog.read", "stock.write"],
  ORDER_MANAGER: ["catalog.read", "orders.read", "orders.manage"],
  VIEWER: ["catalog.read", "orders.read", "sales.read"],
};

export const ROLE_LABELS: Record<ShopActorRole, string> = {
  OWNER: "Propriétaire",
  PLATFORM: "Équipe Kwetu Shop",
  ADMIN: "Administrateur",
  MANAGER: "Responsable commercial",
  PRODUCT_MANAGER: "Gestionnaire du catalogue",
  STOCK_MANAGER: "Gestionnaire des stocks",
  ORDER_MANAGER: "Gestionnaire des commandes",
  VIEWER: "Consultation",
};

/** Une phrase par rôle : ce que la personne pourra faire (mêmes mots que l'app). */
export const ROLE_HINTS: Record<ShopRole, string> = {
  ADMIN: "Tout, sauf l’argent et les réglages. Invite aussi l’équipe.",
  MANAGER: "Articles, stock, promos, commandes et ventes.",
  PRODUCT_MANAGER: "Publie et modifie les articles, change le stock.",
  STOCK_MANAGER: "Change seulement le stock des articles.",
  ORDER_MANAGER: "Prépare et suit les commandes, sans voir les commissions.",
  VIEWER: "Voit les articles, les commandes et les ventes, sans rien changer.",
};

export function isShopRole(value: unknown): value is ShopRole {
  return typeof value === "string" && (SHOP_ROLES as readonly string[]).includes(value);
}

/** Ce que ce rôle a le droit de faire dans la boutique. */
export function roleCan(role: ShopActorRole | null | undefined, permission: ShopPermission) {
  if (!role) return false;
  if (role === "OWNER" || role === "PLATFORM") return true;
  return GRID[role].includes(permission);
}

export function permissionsOf(role: ShopActorRole | null | undefined): ShopPermission[] {
  return SHOP_PERMISSIONS.filter((permission) => roleCan(role, permission));
}

/** Rôles d'équipier qui ont cette permission (pour filtrer en base). */
export function rolesWith(permission: ShopPermission): ShopRole[] {
  return SHOP_ROLES.filter((role) => GRID[role].includes(permission));
}

/**
 * Qui peut attribuer, changer ou retirer ce rôle : le propriétaire tous ; un
 * administrateur tous sauf administrateur (il ne peut ni en créer un autre ni
 * en retirer un).
 */
export function canAssignRole(actor: ShopActorRole | null | undefined, target: ShopRole) {
  if (actor === "OWNER" || actor === "PLATFORM") return true;
  return actor === "ADMIN" && target !== "ADMIN";
}

/** Champs qu'un rôle « stock seulement » peut envoyer en modifiant un article. */
const STOCK_FIELDS = new Set(["quantity", "variants"]);

type StockVariant = { variantKey: string; priceCents: number; sku: string | null };
type SentVariant = {
  optionColor?: string | null;
  optionSize?: string | null;
  priceCents: number;
  sku?: string | null;
};

/**
 * Modification envoyée par un gestionnaire des stocks : seulement le stock,
 * variantes comprises (mêmes variantes, mêmes prix, mêmes références).
 * Retourne la raison du refus, ou null.
 */
export function stockOnlyIssue(
  body: Record<string, unknown>,
  stored: StockVariant[],
  keyOf: (color: string | null | undefined, size: string | null | undefined) => string,
) {
  const extra = Object.keys(body).filter((key) => body[key] !== undefined && !STOCK_FIELDS.has(key));
  if (extra.length) return "Ton rôle permet seulement de changer le stock";
  const sent = body.variants as SentVariant[] | undefined;
  if (sent === undefined) return null;
  if (sent.length !== stored.length) return "Ton rôle ne permet pas d'ajouter ou de retirer une variante";
  const byKey = new Map(stored.map((row) => [row.variantKey, row]));
  for (const row of sent) {
    const before = byKey.get(keyOf(row.optionColor, row.optionSize));
    if (!before) return "Ton rôle ne permet pas d'ajouter ou de retirer une variante";
    if (before.priceCents !== row.priceCents) return "Ton rôle ne permet pas de changer un prix";
    if ((before.sku ?? null) !== (row.sku?.trim() || null)) return "Ton rôle ne permet pas de changer une référence";
  }
  return null;
}

/** Limites d'une équipe : évite qu'une boutique serve à sonder des comptes. */
export const TEAM_MAX_MEMBERS = 30;
export const TEAM_MAX_PENDING = 10;
export const TEAM_INVITES_PER_DAY = 20;
