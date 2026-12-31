/** Boutique désactivée, suspendue ou d'un type désactivé : elle ne publie, n'affiche et ne vend plus. */
import type { Prisma } from "@/generated/prisma/client";
import { prisma, withDbRetry } from "@/lib/prisma";

/**
 * À poser sur toute liste publique d'articles : `{ shop: OPEN_SHOP }`.
 * Un type désactivé par l'équipe masque ses Business ; un Business sans type
 * (créé avant les types) n'est jamais masqué.
 */
export const OPEN_SHOP = {
  isActive: true,
  businessType: { isNot: { isActive: false } },
} satisfies Prisma.ShopWhereInput;

/** À joindre au `select` d'une boutique lue avant `isShopOpen`. */
export const TYPE_ACTIVE = { select: { isActive: true } } as const;

type TypedShop = { businessType?: { isActive?: boolean } | null };

export const typeDisabled = (shop: TypedShop) => shop.businessType?.isActive === false;

/** La même règle que `OPEN_SHOP`, sur une boutique déjà lue. */
export function isShopOpen(shop: { isActive: boolean; businessType: { isActive: boolean } | null }) {
  return shop.isActive && !typeDisabled(shop);
}

export const SHOP_CLOSED_CODE = "SHOP_CLOSED";
export const SHOP_NOT_SELLING_MESSAGE = "Ce Business n’accepte pas d’achat pour le moment";
export const TYPE_DISABLED_MESSAGE =
  "Ce type de commerce est désactivé sur Kwetu Shop pour le moment : aucun nouvel article ni nouvelle vente. Tes commandes en cours continuent.";

/**
 * À poser sur toute remise en ligne : un Business qui attend sa vérification
 * (pharmacie…) ou dont la vérification a été refusée reste fermé. La base le
 * refuse aussi (contrainte `shop_verified_before_active_check`).
 */
export const CAN_REOPEN = {
  verification: { notIn: ["PENDING", "REJECTED"] },
} satisfies Prisma.ShopWhereInput;

type ClosedShop = TypedShop & { suspendedAt?: Date | null; verification?: string | null };

export function closedShopMessage(shop: ClosedShop) {
  if (shop.verification === "PENDING") {
    return "Ce Business attend la vérification de Kwetu Shop : tu pourras mettre des articles en vente dès qu’elle sera validée.";
  }
  if (shop.verification === "REJECTED") {
    return "La vérification de ce Business a été refusée : corrige le dossier depuis Mes Business.";
  }
  if (typeDisabled(shop)) return TYPE_DISABLED_MESSAGE;
  return shop.suspendedAt
    ? "Ce Business est suspendu : aucun article ne peut y être mis en vente tant qu’un remboursement est en attente."
    : "Ce Business est désactivé : aucun article ne peut y être mis en vente. Contacte Kwetu Shop.";
}

/**
 * Un vendeur dont une boutique est fermée n'en ouvre pas une autre pour
 * contourner. Null s'il peut en ouvrir une.
 */
export async function closedSellerMessage(userId: string) {
  const shop = await withDbRetry(() =>
    prisma.shop.findFirst({
      // Un Business en attente de vérification n'est pas une boutique fermée.
      where: { ownerUserId: userId, isActive: false, ...CAN_REOPEN },
      // Désactivation par l'équipe d'abord : le remboursement ne la lève pas.
      orderBy: { suspendedAt: { sort: "asc", nulls: "first" } },
      select: { suspendedAt: true },
    }),
  );
  if (!shop) return null;
  return shop.suspendedAt
    ? "Ton Business est suspendu : règle le remboursement en attente avant d’en ouvrir un autre."
    : "Ton Business a été désactivé : tu ne peux pas en ouvrir un autre. Contacte Kwetu Shop.";
}
