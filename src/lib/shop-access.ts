import type { Prisma } from "@/generated/prisma/client";
import { roleCan, rolesWith, type ShopActorRole, type ShopPermission } from "@/lib/business/roles";
import { assertChipShopOwner } from "@/lib/kyc";
import { TYPE_ACTIVE } from "@/lib/shop-open";
import { prisma, withDbRetry } from "@/lib/prisma";

/** Équipier actif de la boutique (invitation acceptée), ou null. */
async function activeMember(userId: string, shopId: string) {
  return withDbRetry(() =>
    prisma.shopMember.findFirst({
      where: { shopId, userId, status: "ACTIVE" },
      select: { role: true },
    }),
  );
}

/**
 * Droit d'agir sur une boutique. Sans `permission` (« owner ») : propriétaire
 * ou équipe Kwetu Shop seulement, comme avant les équipes. Avec une
 * permission : aussi l'équipier dont le rôle la donne (src/lib/business/roles.ts).
 */
export async function assertCanManageShop(
  userId: string,
  shopId: string,
  permission: ShopPermission = "owner",
) {
  const shop = await withDbRetry(() =>
    prisma.shop.findUnique({ where: { id: shopId }, include: { businessType: TYPE_ACTIVE } }),
  );
  if (!shop) {
    return {
      ok: false as const,
      status: 404 as const,
      shop: null,
      isPlatform: false,
      role: null,
    };
  }
  if (shop.ownerUserId === userId) {
    return {
      ok: true as const,
      status: 200 as const,
      shop,
      isPlatform: false,
      role: "OWNER" as ShopActorRole,
    };
  }
  const { isOwner } = await assertChipShopOwner(userId);
  if (isOwner) {
    return {
      ok: true as const,
      status: 200 as const,
      shop,
      isPlatform: true,
      role: "PLATFORM" as ShopActorRole,
    };
  }
  const member = permission === "owner" ? null : await activeMember(userId, shopId);
  if (member && roleCan(member.role, permission)) {
    return {
      ok: true as const,
      status: 200 as const,
      shop,
      isPlatform: false,
      role: member.role as ShopActorRole,
    };
  }
  return {
    ok: false as const,
    status: 403 as const,
    shop,
    isPlatform: false,
    role: null,
  };
}

/**
 * Vendeur de la boutique (owner) ou owner Kwetu Shop — pas tout membre de l'org système.
 * Avec une permission : aussi l'équipier qui l'a.
 */
export async function canStaffShop(
  userId: string,
  shopId: string,
  permission: ShopPermission = "owner",
) {
  const access = await assertCanManageShop(userId, shopId, permission);
  return access.ok;
}

/** Boutiques gérées : les siennes, et avec une permission celles où le rôle la donne. */
export async function managedShopsWhere(
  userId: string,
  permission: ShopPermission = "owner",
): Promise<{ where: Prisma.ShopWhereInput; isPlatform: boolean }> {
  const { isOwner } = await assertChipShopOwner(userId);
  if (isOwner) return { where: {}, isPlatform: true };
  if (permission === "owner") {
    return {
      where: { ownerUserId: userId, isActive: true },
      isPlatform: false,
    };
  }
  return {
    where: {
      isActive: true,
      OR: [
        { ownerUserId: userId },
        { team: { some: { userId, status: "ACTIVE", role: { in: rolesWith(permission) } } } },
      ],
    },
    isPlatform: false,
  };
}

/** Rôle du compte dans chacune de ces boutiques (propriétaire ou équipier actif). */
export async function shopRolesOf(userId: string, shops: { id: string; ownerUserId: string | null }[]) {
  const roles = new Map<string, ShopActorRole>();
  const others = shops.filter((shop) => shop.ownerUserId !== userId).map((shop) => shop.id);
  for (const shop of shops) if (shop.ownerUserId === userId) roles.set(shop.id, "OWNER");
  if (others.length) {
    const rows = await withDbRetry(() =>
      prisma.shopMember.findMany({
        where: { userId, status: "ACTIVE", shopId: { in: others } },
        select: { shopId: true, role: true },
      }),
    );
    for (const row of rows) roles.set(row.shopId, row.role);
  }
  return roles;
}

/** Équipier actif : il n'achète pas dans sa propre boutique (ventes fictives). */
export async function isShopTeamMember(
  db: Pick<Prisma.TransactionClient, "shopMember">,
  shopId: string,
  userId: string,
) {
  const row = await db.shopMember.findFirst({ where: { shopId, userId, status: "ACTIVE" }, select: { id: true } });
  return Boolean(row);
}
