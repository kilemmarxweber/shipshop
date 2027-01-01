/**
 * Compte Kuetu Shop d'un livreur créé par une organisation (partenaire de
 * livraison ou équipe Kuetu Shop).
 *
 * - Le mot de passe provisoire n'est jamais stocké en clair : il est renvoyé
 *   une seule fois à celui qui crée le compte, qui le transmet au livreur.
 * - Le livreur doit le changer à sa première connexion (même marque que la
 *   réinitialisation par l'équipe Kuetu Shop).
 * - Un compte personnel déjà inscrit avec ce numéro est seulement relié :
 *   l'organisation ne reçoit jamais de mot de passe pour un compte qu'elle n'a
 *   pas créé, et ne peut pas le réinitialiser.
 */
import { randomInt } from "crypto";
import { hashPassword } from "better-auth/crypto";
import { z } from "zod";
import type { Prisma } from "@/generated/prisma/client";
import { emailFromPhone } from "@/lib/auth-register";
import { assertChipShopOwner } from "@/lib/kyc";
import { canResetPassword } from "@/lib/org-access";
import { expiresAtDaysFromNow, passwordForceChangeIdentifier } from "@/lib/password-reset";
import { PeopleError } from "@/lib/people/errors";
import { prisma, withDbRetry } from "@/lib/prisma";
import { ensureMembership } from "@/lib/system-org";

/** Identifiants à transmettre au livreur (montrés une seule fois). */
export type CourierCredentials = {
  /** Numéro de connexion (format international) */
  login: string;
  temporaryPassword: string;
  mustChangePassword: true;
};

// Sans 0/O, 1/l/I : le mot de passe se dicte au téléphone sans erreur.
const UPPER = "ABCDEFGHJKMNPQRSTUVWXYZ";
const LOWER = "abcdefghjkmnpqrstuvwxyz";
const DIGITS = "23456789";
const ALL = UPPER + LOWER + DIGITS;

/** « Kp7m-Q4tz » : 8 caractères aléatoires (≈ 46 bits), une majuscule, une minuscule, un chiffre. */
export function generateTemporaryPassword() {
  const pick = (alphabet: string) => alphabet[randomInt(alphabet.length)]!;
  const chars = [pick(UPPER), pick(LOWER), pick(DIGITS)];
  while (chars.length < 8) chars.push(pick(ALL));
  // Mélange (Fisher–Yates) : les classes imposées ne restent pas en tête.
  for (let i = chars.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [chars[i], chars[j]] = [chars[j]!, chars[i]!];
  }
  return `${chars.slice(0, 4).join("")}-${chars.slice(4).join("")}`;
}

// ─── Zones ──────────────────────────────────────────────────────────────────

export const MAX_COURIER_ZONES = 30;

export const zoneIdsSchema = z
  .array(z.string().trim().min(1).max(40))
  .max(MAX_COURIER_ZONES, `${MAX_COURIER_ZONES} zones au plus`);

/**
 * Zones demandées : `zoneIds` (app à jour) ou l'ancien `zoneId` unique.
 * `undefined` : pas de changement de zones.
 */
export function requestedZoneIds(input: { zoneIds?: string[] | null; zoneId?: string | null }) {
  if (input.zoneIds !== undefined && input.zoneIds !== null) return [...new Set(input.zoneIds)];
  if (input.zoneId !== undefined) return input.zoneId ? [input.zoneId] : [];
  return undefined;
}

/** Vérifie que toutes les zones existent ; renvoie la première (zone principale). */
export async function loadZones(zoneIds: string[]) {
  if (zoneIds.length === 0) return [];
  const rows = await withDbRetry(() =>
    prisma.deliveryZone.findMany({
      where: { id: { in: zoneIds } },
      select: { id: true, centerLat: true, centerLng: true },
    }),
  );
  if (rows.length !== zoneIds.length) throw new PeopleError("Zone inconnue", 400, "BAD_ZONE");
  // Ordre demandé conservé : la première choisie devient la zone principale.
  const byId = new Map(rows.map((row) => [row.id, row]));
  return zoneIds.map((id) => byId.get(id)!);
}

/** Remplace les zones du livreur (dans la transaction de l'appelant). */
export async function replaceCourierZones(
  tx: Prisma.TransactionClient,
  courierId: string,
  zoneIds: string[],
) {
  await tx.courierZone.deleteMany({ where: { courierId, zoneId: { notIn: zoneIds } } });
  if (zoneIds.length > 0) {
    await tx.courierZone.createMany({
      data: zoneIds.map((zoneId) => ({ courierId, zoneId })),
      skipDuplicates: true,
    });
  }
}

// ─── Compte ─────────────────────────────────────────────────────────────────

async function freeEmail(tx: Prisma.TransactionClient, wanted: string | null, phone: string) {
  for (const email of [wanted, emailFromPhone(phone)]) {
    if (!email) continue;
    const taken = await tx.user.findUnique({ where: { email }, select: { id: true } });
    if (!taken) return email;
  }
  throw new PeopleError(
    "Un compte utilise déjà ce numéro ou cet e-mail",
    409,
    "ACCOUNT_CONFLICT",
  );
}

async function markPasswordToChange(tx: Prisma.TransactionClient, userId: string) {
  const identifier = passwordForceChangeIdentifier(userId);
  await tx.verification.deleteMany({ where: { identifier } });
  await tx.verification.create({
    data: { identifier, value: "REQUIRED", expiresAt: expiresAtDaysFromNow() },
  });
}

export type AccountOutcome =
  | { kind: "created"; userId: string; credentials: CourierCredentials }
  | { kind: "linked"; userId: string }
  | { kind: "none" };

/**
 * À la création d'un livreur : relie le compte existant (même numéro, pas
 * encore livreur) ou crée un compte avec un mot de passe provisoire. Appelée
 * dans la transaction qui crée le livreur ; `passwordHash` est calculé avant
 * (le hachage est lent, il ne doit pas tenir la transaction ouverte).
 */
export async function attachCourierAccount(
  tx: Prisma.TransactionClient,
  input: {
    courierId: string;
    name: string;
    phone: string;
    email: string | null;
    /** null : créé par l'équipe Kuetu Shop */
    companyId: string | null;
    temporaryPassword: string;
    passwordHash: string;
  },
): Promise<AccountOutcome> {
  const existing = await tx.user.findUnique({
    where: { phone: input.phone },
    select: { id: true, courierProfile: { select: { id: true } } },
  });
  if (existing) {
    if (existing.courierProfile && existing.courierProfile.id !== input.courierId) return { kind: "none" };
    await tx.courier.update({ where: { id: input.courierId }, data: { userId: existing.id } });
    return { kind: "linked", userId: existing.id };
  }

  const email = await freeEmail(tx, input.email, input.phone);
  const user = await tx.user.create({
    data: { name: input.name, email, phone: input.phone, emailVerified: false },
    select: { id: true },
  });
  await tx.account.create({
    data: {
      userId: user.id,
      accountId: user.id,
      providerId: "credential",
      password: input.passwordHash,
    },
  });
  await tx.wallet.create({ data: { userId: user.id, balanceCents: 0, currency: "USD" } });
  await markPasswordToChange(tx, user.id);
  await tx.courier.update({
    where: { id: input.courierId },
    data: {
      userId: user.id,
      accountProvisionedAt: new Date(),
      accountProvisionedByCompanyId: input.companyId,
    },
  });
  return {
    kind: "created",
    userId: user.id,
    credentials: {
      login: input.phone,
      temporaryPassword: input.temporaryPassword,
      mustChangePassword: true,
    },
  };
}

/** Mot de passe provisoire et son hachage, prêts pour `attachCourierAccount`. */
export async function newTemporaryPassword() {
  const temporaryPassword = generateTemporaryPassword();
  return { temporaryPassword, passwordHash: await hashPassword(temporaryPassword) };
}

/** Après la transaction : appartenance à l'organisation système (comme à l'inscription). */
export async function afterAccountCreated(outcome: AccountOutcome) {
  if (outcome.kind === "created") await ensureMembership(outcome.userId);
}

/**
 * Crée (ou relie) le compte d'un livreur qui n'en a pas encore — livreurs
 * enregistrés avant la création automatique des comptes.
 */
export async function createAccountForCourier(courierId: string, companyId: string | null) {
  const secret = await newTemporaryPassword();
  const outcome = await prisma.$transaction(async (tx) => {
    const courier = await tx.courier.findUnique({
      where: { id: courierId },
      select: { id: true, name: true, phone: true, email: true, userId: true },
    });
    if (!courier) throw new PeopleError("Livreur introuvable", 404, "NOT_FOUND");
    if (courier.userId) throw new PeopleError("Ce livreur a déjà un compte", 409, "HAS_ACCOUNT");
    return attachCourierAccount(tx, {
      courierId: courier.id,
      name: courier.name,
      phone: courier.phone,
      email: courier.email,
      companyId,
      ...secret,
    });
  });
  if (outcome.kind === "none") {
    throw new PeopleError(
      "Ce numéro appartient déjà au compte d'un autre livreur",
      409,
      "PHONE_IS_OTHER_COURIER",
    );
  }
  await afterAccountCreated(outcome);
  return outcome;
}

/**
 * Nouveau mot de passe provisoire. Un partenaire ne le peut que pour un compte
 * qu'il a lui-même créé ; l'équipe Kuetu Shop suit la règle des
 * réinitialisations (jamais un owner ou un admin de la plateforme).
 */
export async function resetCourierPassword(input: {
  courierId: string;
  actorId: string;
  /** null : équipe Kuetu Shop */
  companyId: string | null;
}): Promise<CourierCredentials> {
  const courier = await withDbRetry(() =>
    prisma.courier.findUnique({
      where: { id: input.courierId },
      select: {
        userId: true,
        companyId: true,
        accountProvisionedAt: true,
        accountProvisionedByCompanyId: true,
        user: { select: { phone: true } },
      },
    }),
  );
  if (!courier) throw new PeopleError("Livreur introuvable", 404, "NOT_FOUND");
  if (!courier.userId || !courier.user?.phone) {
    throw new PeopleError("Ce livreur n'a pas encore de compte", 409, "NO_ACCOUNT");
  }
  if (input.companyId) {
    const ownAccount =
      courier.companyId === input.companyId &&
      courier.accountProvisionedAt !== null &&
      courier.accountProvisionedByCompanyId === input.companyId;
    if (!ownAccount) {
      throw new PeopleError(
        "Ce livreur utilise son propre compte : lui seul peut changer son mot de passe (« Mot de passe oublié »)",
        403,
        "NOT_PROVISIONED",
      );
    }
  } else {
    const [actor, target] = await Promise.all([
      assertChipShopOwner(input.actorId),
      assertChipShopOwner(courier.userId),
    ]);
    if (!canResetPassword(actor.role, target.role)) {
      throw new PeopleError("Réinitialisation non autorisée pour ce compte", 403, "FORBIDDEN");
    }
  }

  const userId = courier.userId;
  const secret = await newTemporaryPassword();
  await withDbRetry(() =>
    prisma.$transaction(async (tx) => {
      const account = await tx.account.findFirst({ where: { userId, providerId: "credential" } });
      if (account) {
        await tx.account.update({ where: { id: account.id }, data: { password: secret.passwordHash } });
      } else {
        await tx.account.create({
          data: { userId, accountId: userId, providerId: "credential", password: secret.passwordHash },
        });
      }
      // L'ancien mot de passe ne doit plus ouvrir de session.
      await tx.session.deleteMany({ where: { userId } });
      await markPasswordToChange(tx, userId);
    }),
  );
  return {
    login: courier.user.phone,
    temporaryPassword: secret.temporaryPassword,
    mustChangePassword: true,
  };
}
