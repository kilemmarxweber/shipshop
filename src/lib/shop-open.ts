/** Boutique désactivée ou suspendue : elle ne publie, n'affiche et ne vend plus. */
import { prisma, withDbRetry } from "@/lib/prisma";

/** À poser sur toute liste publique d'articles : `{ shop: OPEN_SHOP }`. */
export const OPEN_SHOP = { isActive: true } as const;

export const SHOP_CLOSED_CODE = "SHOP_CLOSED";

export function closedShopMessage(shop: { suspendedAt?: Date | null }) {
  return shop.suspendedAt
    ? "Cette boutique est suspendue : aucun article ne peut y être mis en vente tant qu’un remboursement est en attente."
    : "Cette boutique est désactivée : aucun article ne peut y être mis en vente. Contacte Kwetu Shop.";
}

/**
 * Un vendeur dont une boutique est fermée n'en ouvre pas une autre pour
 * contourner. Null s'il peut en ouvrir une.
 */
export async function closedSellerMessage(userId: string) {
  const shop = await withDbRetry(() =>
    prisma.shop.findFirst({
      where: { ownerUserId: userId, isActive: false },
      // Désactivation par l'équipe d'abord : le remboursement ne la lève pas.
      orderBy: { suspendedAt: { sort: "asc", nulls: "first" } },
      select: { suspendedAt: true },
    }),
  );
  if (!shop) return null;
  return shop.suspendedAt
    ? "Ta boutique est suspendue : règle le remboursement en attente avant d’en ouvrir une autre."
    : "Ta boutique a été désactivée : tu ne peux pas en ouvrir une autre. Contacte Kwetu Shop.";
}
