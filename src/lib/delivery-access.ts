import { assertChipShopOwner } from "@/lib/kyc";
import { prisma, withDbRetry } from "@/lib/prisma";
import { SYSTEM_ORG_SLUG } from "@/lib/system-org";

/**
 * Membre d'une organisation propre à la boutique. L'organisation système
 * (« chipshop ») ne compte pas : chaque compte de l'app en est membre, et les
 * boutiques créées depuis l'app y sont rattachées.
 */
function ownOrgMember(userId: string) {
  return {
    organization: {
      slug: { not: SYSTEM_ORG_SLUG },
      members: { some: { userId } },
    },
  };
}

/** Admin / owner plateforme Kwetu Shop. */
export async function requirePlatformDeliveryAdmin(userId: string) {
  const { isOwner, role } = await assertChipShopOwner(userId);
  if (!isOwner) {
    return { ok: false as const, status: 403, error: "Accès admin requis" };
  }
  return { ok: true as const, role };
}

/**
 * Peut gérer les tarifs de livraison d’une boutique et voir ses livreurs
 * (owner shop ou plateforme). Les livreurs eux-mêmes se gèrent par la
 * plateforme ou leur partenaire : voir `courierManageAccess`.
 */
export async function canManageShopDelivery(userId: string, shopId: string) {
  const platform = await assertChipShopOwner(userId);
  if (platform.isOwner) {
    const shop = await withDbRetry(() =>
      prisma.shop.findUnique({ where: { id: shopId } }),
    );
    if (!shop) return { ok: false as const, status: 404, error: "Boutique introuvable" };
    return { ok: true as const, shop, isPlatform: true };
  }

  const shop = await withDbRetry(() =>
    prisma.shop.findFirst({
      where: {
        id: shopId,
        OR: [{ ownerUserId: userId }, ownOrgMember(userId)],
      },
    }),
  );
  if (!shop) {
    return { ok: false as const, status: 403, error: "Boutique non autorisée" };
  }
  return { ok: true as const, shop, isPlatform: false };
}

/** Shops que l’utilisateur peut gérer (livraison). */
export async function listManagedShops(userId: string) {
  const platform = await assertChipShopOwner(userId);
  if (platform.isOwner) {
    return withDbRetry(() =>
      prisma.shop.findMany({
        where: { isActive: true },
        select: { id: true, name: true, slug: true, ownerUserId: true },
        orderBy: { name: "asc" },
      }),
    );
  }
  return withDbRetry(() =>
    prisma.shop.findMany({
      where: {
        isActive: true,
        OR: [{ ownerUserId: userId }, ownOrgMember(userId)],
      },
      select: { id: true, name: true, slug: true, ownerUserId: true },
      orderBy: { name: "asc" },
    }),
  );
}

/**
 * Modifier un livreur : équipe Kwetu Shop (tout), ou responsable du partenaire
 * auquel il appartient (`partner`, champs limités). Une boutique ne gère pas
 * les livreurs, même ceux qui lui sont rattachés.
 */
export async function courierManageAccess(userId: string, courierId: string) {
  const courier = await withDbRetry(() =>
    prisma.courier.findUnique({ where: { id: courierId } }),
  );
  if (!courier) {
    return { ok: false as const, status: 404, error: "Livreur introuvable" };
  }
  const platform = await requirePlatformDeliveryAdmin(userId);
  if (platform.ok) return { ok: true as const, courier, role: "platform" as const };
  if (courier.companyId) {
    const member = await withDbRetry(() =>
      prisma.courierCompanyMember.findUnique({
        where: { companyId_userId: { companyId: courier.companyId!, userId } },
        select: { id: true },
      }),
    );
    if (member) return { ok: true as const, courier, role: "partner" as const };
  }
  return {
    ok: false as const,
    status: 403,
    error: "Les livreurs sont gérés par Kwetu Shop ou leur partenaire",
  };
}
