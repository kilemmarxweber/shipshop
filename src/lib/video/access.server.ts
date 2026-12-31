/**
 * Droits sur les vidéos longues d'un article : seuls la boutique de l'article
 * (et l'équipe Kwetu Shop) peuvent en ajouter ou en retirer une.
 */
import { prisma } from "@/lib/prisma";
import { assertCanManageShop } from "@/lib/shop-access";

export async function canManageProductVideo(userId: string, productId: string) {
  const product = await prisma.product.findUnique({
    where: { id: productId },
    select: { shopId: true },
  });
  if (!product) return { ok: false as const, status: 404 as const };
  const access = await assertCanManageShop(userId, product.shopId, "catalog.write");
  return access.ok
    ? { ok: true as const, status: 200 as const }
    : { ok: false as const, status: access.status };
}
