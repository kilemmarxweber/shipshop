/**
 * Owner plateforme : tous les comptes (clients, vendeurs, livreurs,
 * partenaires, équipe) sur une seule liste, filtrée et paginée côté serveur.
 * Les droits sont vérifiés par les routes (assertChipShopOwner).
 */
import type { Prisma } from "@/generated/prisma/client";
import { ageProfile } from "@/lib/age";
import { isPhoneBackedEmail } from "@/lib/auth-register";
import { kycPublic } from "@/lib/kyc";
import { shopFxRates, WALLET_BALANCE_SELECT, walletUsdCents } from "@/lib/money";
import { reactivateUser } from "@/lib/moderation.server";
import { PLATFORM_ROLES } from "@/lib/org-access";
import { partnerStatus } from "@/lib/people/partner-status";
import { reachablePhone } from "@/lib/phone";
import { prisma, withDbRetry } from "@/lib/prisma";
import { SYSTEM_ORG_SLUG } from "@/lib/system-org";

export const USER_ROLES = ["all", "client", "seller", "courier", "partner", "team"] as const;
export type UserRoleFilter = (typeof USER_ROLES)[number];
export const USER_STATUSES = ["all", "active", "disabled", "deletion"] as const;
export type UserStatusFilter = (typeof USER_STATUSES)[number];

export type AdminUserParams = {
  role: UserRoleFilter;
  status: UserStatusFilter;
  q: string;
  page: number;
  pageSize: number;
};

const pick = <T extends string>(value: string | null, allowed: readonly T[], fallback: T): T =>
  allowed.includes(value as T) ? (value as T) : fallback;

export function parseAdminUserParams(search: URLSearchParams): AdminUserParams {
  const page = Number.parseInt(search.get("page") ?? "1", 10);
  const size = Number.parseInt(search.get("pageSize") ?? "20", 10);
  return {
    role: pick(search.get("role"), USER_ROLES, "all"),
    status: pick(search.get("status"), USER_STATUSES, "all"),
    q: (search.get("q") ?? "").trim().slice(0, 80),
    page: Number.isFinite(page) && page > 0 ? page : 1,
    pageSize: Number.isFinite(size) ? Math.min(Math.max(size, 5), 50) : 20,
  };
}

const teamWhere: Prisma.UserWhereInput = {
  members: {
    some: { organization: { slug: SYSTEM_ORG_SLUG }, role: { in: [...PLATFORM_ROLES] } },
  },
};
const sellerWhere: Prisma.UserWhereInput = { ownedShops: { some: {} } };
const courierWhere: Prisma.UserWhereInput = { courierProfile: { isNot: null } };
const partnerWhere: Prisma.UserWhereInput = { courierCompanies: { some: {} } };

function roleWhere(role: UserRoleFilter): Prisma.UserWhereInput {
  if (role === "seller") return sellerWhere;
  if (role === "courier") return courierWhere;
  if (role === "partner") return partnerWhere;
  if (role === "team") return teamWhere;
  // Client : aucun autre rôle (NOT [a, b] = ni a ni b).
  if (role === "client") return { NOT: [sellerWhere, courierWhere, partnerWhere, teamWhere] };
  return {};
}

function statusWhere(status: UserStatusFilter): Prisma.UserWhereInput {
  if (status === "active") return { disabledAt: null };
  if (status === "disabled") return { disabledAt: { not: null } };
  if (status === "deletion") return { deletionRequest: { is: { status: "PENDING" } } };
  return {};
}

function searchWhere(q: string): Prisma.UserWhereInput {
  if (!q) return {};
  const text = { contains: q, mode: "insensitive" as const };
  const digits = q.replace(/\D/g, "");
  return {
    OR: [
      { name: text },
      { email: text },
      ...(digits.length >= 3 ? [{ phone: { contains: digits } }] : []),
      { ownedShops: { some: { name: text } } },
      { courierCompanies: { some: { company: { legalName: text } } } },
      { courierProfile: { is: { company: { legalName: text } } } },
    ],
  };
}

const userSelect = {
  id: true,
  name: true,
  email: true,
  phone: true,
  image: true,
  birthDate: true,
  countryCode: true,
  createdAt: true,
  disabledAt: true,
  disabledReason: true,
  liveAccessGrantedAt: true,
  sellerKyc: true,
  wallet: { select: WALLET_BALANCE_SELECT },
  deletionRequest: { select: { status: true, requestedAt: true } },
  _count: { select: { orders: true } },
  members: {
    where: { organization: { slug: SYSTEM_ORG_SLUG } },
    select: { id: true, role: true },
    take: 1,
  },
  ownedShops: {
    select: {
      id: true,
      name: true,
      slug: true,
      isActive: true,
      logoUrl: true,
      fxCdfPerUsd: true,
      fxKwPerUsd: true,
      _count: { select: { products: true, orders: true } },
    },
    orderBy: { createdAt: "asc" },
  },
  courierProfile: {
    select: {
      id: true,
      archivedAt: true,
      archivedReason: true,
      isAvailable: true,
      accountProvisionedAt: true,
      shop: { select: { id: true, name: true } },
      company: { select: { id: true, legalName: true } },
      _count: { select: { orders: true } },
    },
  },
  courierCompanies: {
    select: {
      role: true,
      company: { select: { id: true, legalName: true, isActive: true, endedAt: true } },
    },
  },
} satisfies Prisma.UserSelect;

type UserRow = Prisma.UserGetPayload<{ select: typeof userSelect }>;

export type AdminUserRole = "client" | "seller" | "courier" | "partner" | "team";

function toDto(user: UserRow) {
  const member = user.members[0] ?? null;
  const team = member?.role === "owner" || member?.role === "admin";
  const roles: AdminUserRole[] = [];
  if (team) roles.push("team");
  if (user.ownedShops.length > 0) roles.push("seller");
  if (user.courierProfile) roles.push("courier");
  if (user.courierCompanies.length > 0) roles.push("partner");
  if (roles.length === 0) roles.push("client");
  const courier = user.courierProfile;
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    /** Adresse technique d'un compte créé par téléphone : à ne pas afficher. */
    emailIsTechnical: isPhoneBackedEmail(user.email),
    phone: reachablePhone(user.phone),
    image: user.image,
    createdAt: user.createdAt,
    disabledAt: user.disabledAt,
    disabledReason: user.disabledReason,
    ...ageProfile(user),
    memberId: member?.id ?? null,
    role: member?.role ?? "member",
    roles,
    ordersCount: user._count.orders,
    // Au taux de son premier Business, sinon au taux par défaut.
    walletBalanceCents: walletUsdCents(user.wallet ?? {}, shopFxRates(user.ownedShops[0])),
    deletionRequestedAt:
      user.deletionRequest?.status === "PENDING" ? user.deletionRequest.requestedAt : null,
    liveAccessGranted: Boolean(user.liveAccessGrantedAt),
    kyc: user.sellerKyc ? kycPublic(user.sellerKyc) : null,
    shops: user.ownedShops.map(({ _count, id, name, slug, isActive, logoUrl }) => ({
      id,
      name,
      slug,
      isActive,
      logoUrl,
      productsCount: _count.products,
      ordersCount: _count.orders,
    })),
    courier: courier
      ? {
          id: courier.id,
          suspended: Boolean(courier.archivedAt),
          suspendedReason: courier.archivedReason,
          available: courier.isAvailable && !courier.archivedAt,
          deliveriesCount: courier._count.orders,
          shop: courier.shop,
          company: courier.company,
        }
      : null,
    partners: user.courierCompanies.map((row) => ({
      id: row.company.id,
      name: row.company.legalName,
      role: row.role,
      status: partnerStatus(row.company),
    })),
  };
}

export type AdminUserDto = ReturnType<typeof toDto>;

const count = (where: Prisma.UserWhereInput) => withDbRetry(() => prisma.user.count({ where }));

export async function listPlatformUsers(params: AdminUserParams) {
  const search = searchWhere(params.q);
  const where: Prisma.UserWhereInput = {
    AND: [search, roleWhere(params.role), statusWhere(params.status)],
  };
  const [rows, total, roleCounts, statusCounts] = await Promise.all([
    withDbRetry(() =>
      prisma.user.findMany({
        where,
        select: userSelect,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: (params.page - 1) * params.pageSize,
        take: params.pageSize,
      }),
    ),
    count(where),
    // Onglets : avec la recherche, sans le statut.
    Promise.all(USER_ROLES.map((role) => count({ AND: [search, roleWhere(role)] }))),
    // Statuts : avec la recherche et l'onglet.
    Promise.all(
      USER_STATUSES.map((status) =>
        count({ AND: [search, roleWhere(params.role), statusWhere(status)] }),
      ),
    ),
  ]);
  return {
    users: rows.map(toDto),
    total,
    page: params.page,
    pageSize: params.pageSize,
    hasMore: params.page * params.pageSize < total,
    counts: {
      roles: Object.fromEntries(USER_ROLES.map((role, i) => [role, roleCounts[i]])) as Record<
        UserRoleFilter,
        number
      >,
      statuses: Object.fromEntries(
        USER_STATUSES.map((status, i) => [status, statusCounts[i]]),
      ) as Record<UserStatusFilter, number>,
    },
  };
}

/**
 * Motif posé sur la fiche livreur quand on désactive son compte. À la
 * réactivation, seule une fiche suspendue avec ce motif est relevée : une
 * suspension décidée à part reste en place.
 */
export const ACCOUNT_DISABLED_COURIER_REASON = "Compte désactivé par l'équipe Kuetu Shop";
/** Le même motif, écrit avant le changement de nom : ces fiches se relèvent aussi. */
const OLD_DISABLED_COURIER_REASON = "Compte désactivé par l'équipe ShipShop";

/** Désactive la connexion ; un livreur ne reçoit plus de courses non plus. */
export async function disableUserAccount(userId: string, reason: string) {
  await withDbRetry(() =>
    prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: userId },
        data: { disabledAt: new Date(), disabledReason: reason },
      });
      await tx.session.deleteMany({ where: { userId } });
      await tx.courier.updateMany({
        where: { userId, archivedAt: null },
        data: {
          archivedAt: new Date(),
          archivedReason: ACCOUNT_DISABLED_COURIER_REASON,
          isAvailable: false,
        },
      });
    }),
  );
}

/** Rouvre le compte (et ses boutiques, comme avant) et la fiche livreur liée. */
export async function enableUserAccount(userId: string) {
  await reactivateUser(userId);
  await withDbRetry(() =>
    prisma.courier.updateMany({
      where: {
        userId,
        archivedReason: { in: [ACCOUNT_DISABLED_COURIER_REASON, OLD_DISABLED_COURIER_REASON] },
      },
      data: { archivedAt: null, archivedReason: null, isAvailable: true },
    }),
  );
}

/** Owner / admin plateforme : jamais visés par ces actions (règle des routes). */
export async function platformTeamIds(userIds: string[]) {
  const rows = await withDbRetry(() =>
    prisma.member.findMany({
      where: {
        userId: { in: userIds },
        organization: { slug: SYSTEM_ORG_SLUG },
        role: { in: [...PLATFORM_ROLES] },
      },
      select: { userId: true },
    }),
  );
  return new Set(rows.map((row) => row.userId));
}
