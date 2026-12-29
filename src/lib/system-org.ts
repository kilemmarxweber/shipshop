import { prisma, withDbRetry } from "@/lib/prisma";

export const SYSTEM_ORG_SLUG = "chipshop";
export const SYSTEM_ORG_NAME = "Kwetu Shop";

/** Organisation plateforme unique — tous les comptes (acheteurs et vendeurs) y sont membres. */
export async function ensureSystemOrganization(ownerUserId?: string) {
  return withDbRetry(async () => {
    let org = await prisma.organization.findUnique({
      where: { slug: SYSTEM_ORG_SLUG },
    });

    if (!org) {
      org = await prisma.organization
        .create({
          data: {
            name: SYSTEM_ORG_NAME,
            slug: SYSTEM_ORG_SLUG,
            metadata: JSON.stringify({ system: true }),
          },
        })
        .catch(async (error: unknown) => {
          // Base neuve, deux premières inscriptions en même temps : l'autre l'a créée.
          if ((error as { code?: string }).code !== "P2002") throw error;
          return prisma.organization.findUniqueOrThrow({ where: { slug: SYSTEM_ORG_SLUG } });
        });
    }

    if (ownerUserId) {
      const existing = await prisma.member.findFirst({
        where: { organizationId: org.id, userId: ownerUserId },
      });
      if (!existing) {
        await prisma.member.create({
          data: {
            organizationId: org.id,
            userId: ownerUserId,
            role: "owner",
          },
        });
      } else if (existing.role !== "owner") {
        // keep first owner; ignore
      }
    }

    return org;
  });
}

/**
 * Rattache un utilisateur à l'org système en member s'il n'y est pas déjà.
 * Acheteurs (achats seulement) et vendeurs : même rôle de départ.
 * Un rôle déjà attribué (owner/admin) n'est jamais rétrogradé.
 */
export async function ensureMembership(userId: string) {
  const org = await ensureSystemOrganization();
  const member = await withDbRetry(() =>
    prisma.member.findFirst({
      where: { organizationId: org.id, userId },
    }),
  );
  if (member) return { org, member };

  const created = await withDbRetry(() =>
    prisma.member.create({
      data: {
        organizationId: org.id,
        userId,
        role: "member",
      },
    }),
  );
  return { org, member: created };
}

/** @deprecated alias — même comportement que ensureMembership */
export const ensureSellerMembership = ensureMembership;

/** Tous les users existants deviennent members Kwetu Shop (rôle member par défaut). */
export async function backfillSystemMemberships() {
  const org = await ensureSystemOrganization();
  const missing = await withDbRetry(() =>
    prisma.user.findMany({
      where: { members: { none: { organizationId: org.id } } },
      select: { id: true },
    }),
  );
  if (missing.length === 0) return { org, created: 0 };

  await withDbRetry(() =>
    prisma.member.createMany({
      data: missing.map((u) => ({
        organizationId: org.id,
        userId: u.id,
        role: "member",
      })),
    }),
  );
  return { org, created: missing.length };
}
