/**
 * Gestion des utilisateurs — qui peut voir et faire quoi.
 *
 * - Boutique : son propriétaire et l'équipe Kwetu Shop (jamais « tout membre de
 *   l'organisation » : toutes les boutiques de l'app partagent l'organisation
 *   système, dont chaque compte est membre). La boutique consulte ; elle ne
 *   gère pas les livreurs.
 * - Partenaire de livraison : créé par l'équipe Kwetu Shop ; ses responsables
 *   (CourierCompanyMember) ajoutent et gèrent ses livreurs.
 * - Équipe Kwetu Shop : tout, y compris le statut des partenariats.
 *
 * Toutes les vérifications sont faites ici, côté serveur.
 */
import { assertChipShopOwner } from "@/lib/kyc";
import { prisma, withDbRetry } from "@/lib/prisma";
import { takeDistributedRateLimit } from "@/lib/security/rate-limit";
import { assertCanManageShop } from "@/lib/shop-access";

export type AccessError = { ok: false; status: number; error: string };

/** Accès en lecture aux personnes liées à une boutique. */
export async function shopPeopleAccess(userId: string, shopId: string | null | undefined) {
  if (!shopId) {
    return { ok: false as const, status: 400, error: "Boutique requise" };
  }
  const access = await assertCanManageShop(userId, shopId);
  if (!access.ok || !access.shop) {
    return {
      ok: false as const,
      status: access.status === 404 ? 404 : 403,
      error: access.status === 404 ? "Boutique introuvable" : "Boutique non autorisée",
    };
  }
  return {
    ok: true as const,
    shop: access.shop,
    /** Équipe Kwetu Shop : peut aussi gérer livreurs et partenaires. */
    isPlatform: access.isPlatform,
  };
}

export type PartnerRole = "platform" | "partner";

/** Gestion d'un partenaire : équipe Kwetu Shop ou responsable du partenaire. */
export async function partnerAccess(userId: string, companyId: string) {
  const company = await withDbRetry(() =>
    prisma.courierCompany.findUnique({ where: { id: companyId } }),
  );
  if (!company) {
    return { ok: false as const, status: 404, error: "Partenaire introuvable" };
  }
  const platform = await assertChipShopOwner(userId);
  if (platform.isOwner) {
    return { ok: true as const, company, role: "platform" as PartnerRole, memberRole: null };
  }
  const member = await withDbRetry(() =>
    prisma.courierCompanyMember.findUnique({
      where: { companyId_userId: { companyId, userId } },
      select: { role: true },
    }),
  );
  if (!member) {
    return { ok: false as const, status: 403, error: "Partenaire non autorisé" };
  }
  return {
    ok: true as const,
    company,
    role: "partner" as PartnerRole,
    memberRole: member.role,
  };
}

/** Partenaires que l'utilisateur gère (tous pour l'équipe Kwetu Shop). */
export async function managedPartnerScope(userId: string) {
  const platform = await assertChipShopOwner(userId);
  if (platform.isOwner) return { isPlatform: true as const, companyIds: null };
  const rows = await withDbRetry(() =>
    prisma.courierCompanyMember.findMany({
      where: { userId },
      select: { companyId: true },
    }),
  );
  return { isPlatform: false as const, companyIds: rows.map((row) => row.companyId) };
}

/** Lecture : 120 requêtes / min ; écriture : 30 / min (par compte). */
export async function peopleRateLimit(userId: string, kind: "read" | "write") {
  const max = kind === "read" ? 120 : 30;
  const result = await takeDistributedRateLimit(`people:${kind}:${userId}`, max, 60_000);
  return result.allowed;
}
