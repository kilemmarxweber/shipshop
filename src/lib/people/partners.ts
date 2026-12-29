/**
 * Partenaires de livraison — écritures. L'appelant a déjà vérifié l'accès
 * (`partnerAccess`) ; chaque fonction re-vérifie que le livreur ou le
 * responsable appartient bien au partenaire visé (pas d'IDOR par l'identifiant).
 *
 * Rien n'est supprimé : retirer un livreur ne touche ni son compte ni ses
 * courses ; terminer un partenariat garde livreurs et historique.
 */
import { MAX_WEIGHT_GRAMS, VEHICLE_TYPES, vehicleData } from "@/lib/delivery/vehicle";
import { resolveCity } from "@/lib/geo/cities";
import { z } from "zod";
import {
  afterAccountCreated,
  attachCourierAccount,
  createAccountForCourier,
  loadZones,
  newTemporaryPassword,
  replaceCourierZones,
  requestedZoneIds,
  resetCourierPassword,
  zoneIdsSchema,
  type CourierCredentials,
} from "@/lib/people/courier-account";
import { PeopleError } from "@/lib/people/errors";
import { defaultPosition, placeData, placePosition, placeShape } from "@/lib/people/place";
import { normalizeAccountPhone } from "@/lib/phone";
import { enqueueNotificationSafe } from "@/lib/notify/engine";
import { canTransition, partnerStatus, type PartnerAction } from "@/lib/people/partner-status";
import type { Prisma } from "@/generated/prisma/client";
import { prisma, withDbRetry } from "@/lib/prisma";
import { recordAction } from "@/lib/supervision/service";
import { logSecurityEvent } from "@/lib/security/security-events";
import { isPublicUploadPath } from "@/lib/upload-url";

export { PeopleError };

const text = (max: number) => z.string().trim().max(max);
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((value) => (value ? value : null));

const logoUrl = z
  .string()
  .trim()
  .max(500)
  .nullish()
  .transform((value) => value || null)
  .refine((value) => value === null || isPublicUploadPath(value), {
    message: "Logo : envoyez l'image depuis l'application",
  });

const phone = z
  .string()
  .trim()
  .min(6)
  .max(40)
  .transform((value, ctx) => {
    const normalized = normalizeAccountPhone(value);
    if (!normalized) {
      ctx.addIssue({ code: "custom", message: "Numéro de téléphone invalide" });
      return z.NEVER;
    }
    return normalized;
  });

const email = z
  .string()
  .trim()
  .toLowerCase()
  .max(160)
  .email()
  .nullish()
  .or(z.literal("").transform(() => null))
  .transform((value) => value || null);

/** Un ou plusieurs moyens de transport, le principal d'abord. */
const vehicleTypes = z.array(z.enum(VEHICLE_TYPES, "Moyen de transport inconnu")).max(VEHICLE_TYPES.length);

/** Champs qu'un partenaire modifie lui-même. */
export const partnerInfoSchema = z
  .object({
    contactName: optionalText(120),
    phone: phone.nullish(),
    email,
    ...placeShape,
    /** Ancienne version : adresse en texte libre. */
    address: optionalText(400),
    vehicleTypes,
    coverage: optionalText(500),
    logoUrl,
  })
  .strict()
  .partial();

/** + champs légaux, réservés à l'équipe Kwetu Shop. */
export const partnerAdminSchema = partnerInfoSchema
  .extend({
    legalName: text(160).min(2),
    rccm: optionalText(80),
    idnat: optionalText(80),
  })
  .strict()
  .partial();

export const createPartnerSchema = partnerAdminSchema.required({ legalName: true }).extend({
  /** Compte Kwetu Shop du premier responsable (numéro du compte). */
  managerPhone: phone.optional(),
});

export const partnerStatusSchema = z
  .object({
    action: z.enum(["suspend", "reactivate", "end"]),
    reason: optionalText(240),
  })
  .strict();

export const addMemberSchema = z
  .object({ phone, role: z.enum(["owner", "manager"]).default("manager") })
  .strict();

export const addCourierSchema = z
  .object({
    firstName: text(80).min(1),
    lastName: text(80).min(1),
    postnom: optionalText(80),
    phone,
    email,
    ...placeShape,
    /** Ancienne version : adresse en texte libre. */
    address: text(400).min(3).optional(),
    /** Ancienne app : une seule zone. */
    zoneId: z.string().trim().max(40).nullish(),
    /** Une ou plusieurs zones ; la première est la zone principale. */
    zoneIds: zoneIdsSchema.optional(),
    vehicleTypes: vehicleTypes.optional(),
    /** Ancienne version : un seul moyen de transport. */
    vehicleType: z.enum(VEHICLE_TYPES).nullish(),
    /** Charge maximale ; vide : sans limite connue. */
    maxWeightGrams: z.number().int().min(100).max(MAX_WEIGHT_GRAMS).nullish(),
    /** Rattacher un livreur indépendant déjà inscrit avec ce numéro. */
    attachExisting: z.boolean().optional(),
  })
  .strict();

export const updateCourierSchema = z
  .object({
    firstName: text(80).min(1),
    lastName: text(80).min(1),
    postnom: optionalText(80),
    phone,
    email,
    ...placeShape,
    address: text(400).min(3),
    zoneId: z.string().trim().max(40).nullable(),
    zoneIds: zoneIdsSchema,
    isAvailable: z.boolean(),
    vehicleTypes,
    vehicleType: z.enum(VEHICLE_TYPES).nullish(),
    /** Charge maximale ; vide : sans limite connue. */
    maxWeightGrams: z.number().int().min(100).max(MAX_WEIGHT_GRAMS).nullish(),
  })
  .strict()
  .partial();

/**
 * - `remove_from_partner`, `release_shop` : affectation du livreur ;
 * - `create_account` : compte Kwetu Shop pour un livreur qui n'en a pas ;
 * - `reset_password` : nouveau mot de passe provisoire (owner du partenaire) ;
 * - `suspend`, `reactivate` : suspension par l'équipe Kwetu Shop.
 */
export const courierActionSchema = z
  .object({
    action: z.enum([
      "remove_from_partner",
      "release_shop",
      "create_account",
      "reset_password",
      "suspend",
      "reactivate",
    ]),
    reason: optionalText(240),
  })
  .strict();

export const memberRoleSchema = z.object({ role: z.enum(["owner", "manager"]) }).strict();

function audit(type: string, actorId: string, detail: Record<string, unknown>) {
  logSecurityEvent({
    type,
    severity: "info",
    userId: actorId,
    endpoint: "/api/partners",
    detail: detail as never,
  });
}

function fullName(input: { firstName: string; lastName: string; postnom?: string | null }) {
  return [input.firstName, input.postnom, input.lastName].filter(Boolean).join(" ").slice(0, 120);
}

async function memberUserIds(companyId: string) {
  const rows = await withDbRetry(() =>
    prisma.courierCompanyMember.findMany({ where: { companyId }, select: { userId: true } }),
  );
  return rows.map((row) => row.userId);
}

// ─── Partenaire ─────────────────────────────────────────────────────────────

export async function createPartner(actorId: string, input: z.infer<typeof createPartnerSchema>) {
  const { managerPhone, lat, lng, ...fields } = input;
  const city = await resolveCity({ cityId: input.cityId });
  const place = { ...placeData(input, city), ...placePosition({ lat, lng }, city) };
  const manager = managerPhone
    ? await withDbRetry(() =>
        prisma.user.findUnique({ where: { phone: managerPhone }, select: { id: true, name: true } }),
      )
    : null;
  if (managerPhone && !manager) {
    throw new PeopleError("Aucun compte Kwetu Shop avec ce numéro", 404, "MANAGER_NOT_FOUND");
  }
  const company = await prisma.$transaction(async (tx) => {
    const created = await tx.courierCompany.create({
      data: { ...fields, ...place, legalName: fields.legalName },
    });
    if (manager) {
      await tx.courierCompanyMember.create({
        data: { companyId: created.id, userId: manager.id, role: "owner", addedByUserId: actorId },
      });
    }
    return created;
  });
  audit("partner.created", actorId, { companyId: company.id, manager: manager?.id ?? null });
  if (manager) await notifyManagerAdded(company.id, company.legalName, manager.id);
  return company;
}

export async function updatePartner(
  actorId: string,
  companyId: string,
  role: "platform" | "partner",
  body: unknown,
) {
  const schema = role === "platform" ? partnerAdminSchema : partnerInfoSchema;
  const data = schema.parse(body);
  if (Object.keys(data).length === 0) {
    throw new PeopleError("Rien à modifier", 400, "EMPTY");
  }
  const { lat, lng, ...fields } = data;
  const before = await withDbRetry(() =>
    prisma.courierCompany.findUnique({ where: { id: companyId }, select: { address: true, cityId: true } }),
  );
  if (!before) throw new PeopleError("Partenaire introuvable", 404, "NOT_FOUND");
  const city = await resolveCity({ cityId: data.cityId === undefined ? before.cityId : data.cityId });
  const position = placePosition({ lat, lng }, city);
  const company = await withDbRetry(() =>
    prisma.courierCompany.update({
      where: { id: companyId },
      data: {
        ...fields,
        ...placeData(data, city, before),
        ...(position === undefined ? {} : (position ?? { lat: null, lng: null })),
      },
    }),
  );
  audit("partner.updated", actorId, { companyId, fields: Object.keys(data), role });
  return company;
}

const STATUS_COPY: Record<PartnerAction, { title: string; body: (name: string) => string }> = {
  suspend: {
    title: "Partenariat suspendu",
    body: (name) => `Le partenariat ${name} est suspendu : ses livreurs ne reçoivent plus de nouvelles courses.`,
  },
  reactivate: {
    title: "Partenariat réactivé",
    body: (name) => `Le partenariat ${name} est de nouveau actif.`,
  },
  end: {
    title: "Partenariat terminé",
    body: (name) =>
      `Le partenariat ${name} a pris fin. Les comptes des livreurs et leur historique sont conservés.`,
  },
};

export async function setPartnerStatus(
  actorId: string,
  companyId: string,
  input: z.infer<typeof partnerStatusSchema>,
) {
  const now = new Date();
  const updated = await prisma.$transaction(async (tx) => {
    const company = await tx.courierCompany.findUnique({ where: { id: companyId } });
    if (!company) throw new PeopleError("Partenaire introuvable", 404, "NOT_FOUND");
    const from = partnerStatus(company);
    if (!canTransition(from, input.action)) {
      throw new PeopleError("Action impossible pour ce statut", 409, "BAD_TRANSITION", { status: from });
    }
    if (
      input.action !== "suspend" &&
      input.action !== "end" &&
      (await tx.lossClaim.count({ where: { companyId, paidBy: "PLATFORM", repaidAt: null } }))
    ) {
      throw new PeopleError("Cette société doit d'abord rembourser Kwetu Shop (colis perdu, amende comprise)", 409, "LOSS_DEBT");
    }
    const data =
      input.action === "suspend"
        ? { isActive: false, suspendedAt: now, statusReason: input.reason }
        : input.action === "end"
          ? { isActive: false, endedAt: now, statusReason: input.reason }
          : { isActive: true, suspendedAt: null, endedAt: null, statusReason: null };
    // Mise à jour conditionnelle : deux clics simultanés n'appliquent qu'une fois.
    const result = await tx.courierCompany.updateMany({
      where: { id: companyId, updatedAt: company.updatedAt },
      data,
    });
    if (result.count === 0) {
      throw new PeopleError("Le partenaire vient d'être modifié, réessayez", 409, "CONFLICT");
    }
    return tx.courierCompany.findUniqueOrThrow({ where: { id: companyId } });
  });
  audit(`partner.${input.action}`, actorId, { companyId, reason: input.reason ?? null });
  await recordAction({
    kind: input.action === "suspend" ? "SUSPENSION" : input.action === "end" ? "PARTNERSHIP_END" : "REACTIVATION",
    reason: input.reason ?? "Motif non précisé",
    actorUserId: actorId,
    companyId,
  }).catch((error) => console.error("[supervision] partner", error));

  // Responsables et livreurs ayant un compte sont prévenus.
  const [members, couriers] = await Promise.all([
    memberUserIds(companyId),
    withDbRetry(() =>
      prisma.courier.findMany({
        where: { companyId, userId: { not: null }, archivedAt: null },
        select: { userId: true },
      }),
    ),
  ]);
  const copy = STATUS_COPY[input.action];
  const recipients = new Set([...members, ...couriers.map((row) => row.userId!)]);
  for (const userId of recipients) {
    await enqueueNotificationSafe({
      userId,
      eventType: `partner.${input.action}`,
      category: "delivery",
      priority: "high",
      title: copy.title,
      body: copy.body(updated.legalName),
      href: members.includes(userId) ? `/partner?id=${companyId}` : "/courier",
      data: { companyId },
      dedupeKey: `partner.${input.action}:${companyId}:${updated.updatedAt.getTime()}:${userId}`,
      groupKey: `partner:${companyId}`,
    });
  }
  return updated;
}

// ─── Responsables ───────────────────────────────────────────────────────────

async function notifyManagerAdded(companyId: string, name: string, userId: string) {
  await enqueueNotificationSafe({
    userId,
    eventType: "partner.manager_added",
    category: "delivery",
    title: "Espace partenaire ouvert",
    body: `Vous gérez désormais les livreurs de ${name} dans Kwetu Shop.`,
    href: `/partner?id=${companyId}`,
    data: { companyId },
    dedupeKey: `partner.manager_added:${companyId}:${userId}`,
  });
}

export async function addPartnerMember(
  actorId: string,
  companyId: string,
  input: z.infer<typeof addMemberSchema>,
) {
  const user = await withDbRetry(() =>
    prisma.user.findUnique({ where: { phone: input.phone }, select: { id: true } }),
  );
  if (!user) throw new PeopleError("Aucun compte Kwetu Shop avec ce numéro", 404, "USER_NOT_FOUND");
  const company = await withDbRetry(() =>
    prisma.courierCompany.findUniqueOrThrow({ where: { id: companyId }, select: { legalName: true } }),
  );
  const member = await withDbRetry(() =>
    prisma.courierCompanyMember.upsert({
      where: { companyId_userId: { companyId, userId: user.id } },
      create: { companyId, userId: user.id, role: input.role, addedByUserId: actorId },
      update: { role: input.role },
    }),
  );
  audit("partner.member_added", actorId, { companyId, userId: user.id, role: input.role });
  await notifyManagerAdded(companyId, company.legalName, user.id);
  return member;
}

/** Le partenaire garde toujours au moins un owner. */
async function assertKeepsAnOwner(
  tx: Prisma.TransactionClient,
  companyId: string,
  memberId: string,
) {
  const owners = await tx.courierCompanyMember.count({
    where: { companyId, role: "owner", id: { not: memberId } },
  });
  if (owners === 0) {
    throw new PeopleError(
      "Le partenaire doit garder au moins un owner : nommez-en un autre d'abord",
      409,
      "LAST_OWNER",
    );
  }
}

/** Retire l'accès à l'espace partenaire ; le compte Kwetu Shop reste intact. */
export async function removePartnerMember(actorId: string, companyId: string, memberId: string) {
  await prisma.$transaction(async (tx) => {
    const member = await tx.courierCompanyMember.findFirst({ where: { id: memberId, companyId } });
    if (!member) throw new PeopleError("Responsable introuvable", 404, "NOT_FOUND");
    if (member.role === "owner") await assertKeepsAnOwner(tx, companyId, memberId);
    await tx.courierCompanyMember.delete({ where: { id: memberId } });
  });
  audit("partner.member_removed", actorId, { companyId, memberId });
}

/** Owner ↔ responsable (manager). */
export async function setPartnerMemberRole(
  actorId: string,
  companyId: string,
  memberId: string,
  input: z.infer<typeof memberRoleSchema>,
) {
  const member = await prisma.$transaction(async (tx) => {
    const current = await tx.courierCompanyMember.findFirst({ where: { id: memberId, companyId } });
    if (!current) throw new PeopleError("Responsable introuvable", 404, "NOT_FOUND");
    if (current.role === input.role) return current;
    if (current.role === "owner") await assertKeepsAnOwner(tx, companyId, memberId);
    return tx.courierCompanyMember.update({ where: { id: memberId }, data: { role: input.role } });
  });
  audit("partner.member_role", actorId, { companyId, memberId, role: input.role });
  return member;
}

// ─── Livreurs du partenaire ─────────────────────────────────────────────────

async function notifyCourier(
  userId: string | null,
  event: string,
  title: string,
  body: string,
  key: string,
) {
  if (!userId) return;
  await enqueueNotificationSafe({
    userId,
    eventType: event,
    category: "delivery",
    title,
    body,
    href: "/courier",
    dedupeKey: `${event}:${key}`,
  });
}

export async function addPartnerCourier(
  actorId: string,
  companyId: string,
  input: z.infer<typeof addCourierSchema>,
) {
  const company = await withDbRetry(() =>
    prisma.courierCompany.findUniqueOrThrow({ where: { id: companyId } }),
  );
  if (partnerStatus(company) !== "active") {
    throw new PeopleError("Partenariat suspendu ou terminé : ajout impossible", 409, "PARTNER_INACTIVE");
  }
  const zoneIds = requestedZoneIds(input) ?? [];
  const zones = await loadZones(zoneIds);
  const zone = zones[0] ?? null;
  const city = await resolveCity({ cityId: input.cityId });
  const place = placeData(input, city);
  if (!place.address) throw new PeopleError("Indiquez l'adresse du livreur", 400, "ADDRESS_REQUIRED");
  const position = placePosition(input, city) ?? defaultPosition({ zone, city });
  // Haché avant la transaction : le hachage est lent.
  const secret = await newTemporaryPassword();

  const result = await prisma.$transaction(async (tx): Promise<{
    courierId: string;
    userId: string | null;
    attached: boolean;
    credentials: CourierCredentials | null;
    accountCreated: boolean;
  }> => {
    const existing = await tx.courier.findFirst({
      where: { phone: input.phone },
      select: { id: true, name: true, companyId: true, userId: true, archivedAt: true },
    });
    if (existing) {
      if (existing.companyId === companyId) {
        throw new PeopleError("Ce livreur fait déjà partie de votre flotte", 409, "ALREADY_MEMBER");
      }
      if (existing.companyId) {
        throw new PeopleError("Ce livreur travaille déjà avec un autre partenaire", 409, "OTHER_PARTNER");
      }
      if (existing.archivedAt) {
        throw new PeopleError("Ce livreur est suspendu par Kwetu Shop", 409, "COURIER_SUSPENDED");
      }
      if (!input.attachExisting) {
        throw new PeopleError(
          "Un livreur indépendant utilise déjà ce numéro",
          409,
          "COURIER_EXISTS",
          { courier: { id: existing.id, name: existing.name } },
        );
      }
      const attached = await tx.courier.updateMany({
        where: { id: existing.id, companyId: null },
        data: { companyId },
      });
      if (attached.count === 0) {
        throw new PeopleError("Le livreur vient d'être modifié, réessayez", 409, "CONFLICT");
      }
      return {
        courierId: existing.id,
        userId: existing.userId,
        attached: true,
        credentials: null,
        accountCreated: false,
      };
    }

    const created = await tx.courier.create({
      data: {
        name: fullName(input),
        firstName: input.firstName,
        lastName: input.lastName,
        postnom: input.postnom,
        phone: input.phone,
        email: input.email,
        ...place,
        zoneId: zone?.id ?? null,
        ...position,
        ...vehicleData(input),
        maxWeightGrams: input.maxWeightGrams ?? null,
        companyId,
        isAvailable: true,
      },
      select: { id: true, name: true },
    });
    await replaceCourierZones(tx, created.id, zoneIds);
    // Compte Kwetu Shop : celui du même numéro s'il existe, sinon un compte neuf
    // avec mot de passe provisoire, transmis par le partenaire au livreur.
    const account = await attachCourierAccount(tx, {
      courierId: created.id,
      name: created.name,
      phone: input.phone,
      email: input.email,
      companyId,
      ...secret,
    });
    return {
      courierId: created.id,
      userId: account.kind === "none" ? null : account.userId,
      attached: false,
      credentials: account.kind === "created" ? account.credentials : null,
      accountCreated: account.kind === "created",
    };
  });
  if (result.accountCreated && result.userId) {
    await afterAccountCreated({ kind: "created", userId: result.userId, credentials: result.credentials! });
  }

  // Jamais le mot de passe dans le journal.
  audit("partner.courier_added", actorId, {
    companyId,
    courierId: result.courierId,
    userId: result.userId,
    attached: result.attached,
    accountCreated: result.accountCreated,
    zones: zoneIds.length,
  });
  await notifyCourier(
    result.userId,
    "partner.courier_added",
    "Bienvenue dans la flotte",
    `${company.legalName} vous a ajouté comme livreur partenaire.`,
    `${companyId}:${result.courierId}:${Date.now()}`,
  );
  return result;
}

export async function updatePartnerCourier(
  actorId: string,
  companyId: string,
  courierId: string,
  input: z.infer<typeof updateCourierSchema>,
) {
  if (Object.keys(input).length === 0) throw new PeopleError("Rien à modifier", 400, "EMPTY");
  const courier = await withDbRetry(() =>
    prisma.courier.findFirst({
      where: { id: courierId, companyId },
      include: { zone: { select: { centerLat: true, centerLng: true } } },
    }),
  );
  if (!courier) throw new PeopleError("Livreur introuvable dans ce partenaire", 404, "NOT_FOUND");
  if (input.isAvailable === true && courier.archivedAt) {
    throw new PeopleError("Livreur suspendu par Kwetu Shop", 409, "COURIER_SUSPENDED");
  }
  const zoneIds = requestedZoneIds(input);
  const zones = zoneIds ? await loadZones(zoneIds) : null;
  const { firstName, lastName, postnom, phone, email, isAvailable, maxWeightGrams } = input;
  const city = await resolveCity({ cityId: input.cityId === undefined ? courier.cityId : input.cityId });
  const place = placeData(input, city, courier);
  if (place.address === null) throw new PeopleError("Indiquez l'adresse du livreur", 400, "ADDRESS_REQUIRED");
  const position = placePosition(input, city);
  const names = {
    firstName: input.firstName ?? courier.firstName ?? "",
    lastName: input.lastName ?? courier.lastName ?? "",
    postnom: input.postnom === undefined ? courier.postnom : input.postnom,
  };
  const renamed =
    input.firstName !== undefined || input.lastName !== undefined || input.postnom !== undefined;
  const updated = await prisma.$transaction(async (tx) => {
    if (zoneIds) await replaceCourierZones(tx, courierId, zoneIds);
    return tx.courier.update({
      where: { id: courierId },
      data: {
        ...{ firstName, lastName, postnom, phone, email, isAvailable, maxWeightGrams },
        ...place,
        ...vehicleData(input, courier),
        ...(zoneIds ? { zoneId: zoneIds[0] ?? null } : {}),
        // Position retirée : retour au centre de sa zone ou de sa ville.
        ...(position === undefined
          ? {}
          : (position ?? defaultPosition({ zone: zones ? zones[0] : courier.zone, city }))),
        ...(renamed && names.firstName && names.lastName ? { name: fullName(names) } : {}),
      },
    });
  });
  audit("partner.courier_updated", actorId, { companyId, courierId, fields: Object.keys(input) });
  if (input.isAvailable !== undefined && input.isAvailable !== courier.isAvailable) {
    await notifyCourier(
      courier.userId,
      "partner.courier_availability",
      input.isAvailable ? "Vous êtes disponible" : "Vous êtes en pause",
      input.isAvailable
        ? "Votre partenaire vous a remis disponible : vous pouvez recevoir des courses."
        : "Votre partenaire vous a mis en pause : plus de nouvelles courses pour l'instant.",
      `${courierId}:${updated.updatedAt.getTime()}`,
    );
  }
  return updated;
}

export type PartnerActor = { role: "platform" | "partner"; memberRole: string | null };

/** Owner du partenaire ou équipe Kwetu Shop : gestion des accès. */
export function isPartnerOwner(actor: PartnerActor) {
  return actor.role === "platform" || actor.memberRole === "owner";
}

export async function partnerCourierAction(
  actorId: string,
  companyId: string,
  courierId: string,
  input: z.infer<typeof courierActionSchema>,
  actor: PartnerActor,
): Promise<{ ongoing?: number; credentials?: CourierCredentials; linked?: boolean }> {
  const inFleet = await withDbRetry(() =>
    prisma.courier.findFirst({ where: { id: courierId, companyId }, select: { id: true, userId: true } }),
  );
  if (!inFleet) throw new PeopleError("Livreur introuvable dans ce partenaire", 404, "NOT_FOUND");

  switch (input.action) {
    case "create_account": {
      const outcome = await createAccountForCourier(courierId, actor.role === "platform" ? null : companyId);
      audit("partner.courier_account_created", actorId, { companyId, courierId, kind: outcome.kind });
      return outcome.kind === "created" ? { credentials: outcome.credentials } : { linked: true };
    }
    case "reset_password": {
      if (!isPartnerOwner(actor)) {
        throw new PeopleError("Réservé à l'owner du partenaire", 403, "OWNER_ONLY");
      }
      const credentials = await resetCourierPassword({
        courierId,
        actorId,
        companyId: actor.role === "platform" ? null : companyId,
      });
      audit("partner.courier_password_reset", actorId, { companyId, courierId });
      await notifyCourier(
        inFleet.userId,
        "partner.courier_password_reset",
        "Nouveau mot de passe",
        "Votre organisation vous a donné un nouveau mot de passe provisoire. Changez-le à la prochaine connexion.",
        `${courierId}:${Date.now()}`,
      );
      return { credentials };
    }
    case "suspend":
    case "reactivate":
      if (actor.role !== "platform") {
        throw new PeopleError("La suspension se gère par l'équipe Kwetu Shop", 403, "FORBIDDEN");
      }
      await setCourierSuspension(actorId, courierId, input.action, input.reason ?? null);
      return {};
    default:
      return assignmentAction(actorId, companyId, courierId, input.action);
  }
}

/** Suspension Kwetu Shop : plus aucune course, même si son partenaire le remet disponible. */
export async function setCourierSuspension(
  actorId: string,
  courierId: string,
  action: "suspend" | "reactivate",
  reason: string | null,
) {
  const result = await withDbRetry(() =>
    prisma.courier.updateMany({
      where: action === "suspend" ? { id: courierId, archivedAt: null } : { id: courierId, archivedAt: { not: null } },
      data:
        action === "suspend"
          ? { archivedAt: new Date(), archivedReason: reason, isAvailable: false }
          : { archivedAt: null, archivedReason: null, isAvailable: true },
    }),
  );
  if (result.count === 0) {
    throw new PeopleError(
      action === "suspend" ? "Livreur déjà suspendu" : "Ce livreur n'est pas suspendu",
      409,
      "BAD_TRANSITION",
    );
  }
  audit(`courier.${action}`, actorId, { courierId, reason });
  const owner = await withDbRetry(() =>
    prisma.courier.findUnique({ where: { id: courierId }, select: { companyId: true, name: true } }),
  );
  await recordAction({
    kind: action === "suspend" ? "SUSPENSION" : "REACTIVATION",
    reason: reason ?? "Motif non précisé",
    actorUserId: actorId,
    courierId,
    companyId: owner?.companyId,
    details: { courier: owner?.name ?? null },
  }).catch((error) => console.error("[supervision] courier", error));
  const courier = await withDbRetry(() =>
    prisma.courier.findUnique({ where: { id: courierId }, select: { userId: true } }),
  );
  await notifyCourier(
    courier?.userId ?? null,
    `courier.${action}`,
    action === "suspend" ? "Compte livreur suspendu" : "Compte livreur réactivé",
    action === "suspend"
      ? `Kwetu Shop a suspendu votre activité de livreur${reason ? ` : ${reason}` : ""}.`
      : "Vous pouvez de nouveau recevoir des courses.",
    `${courierId}:${Date.now()}`,
  );
}

async function assignmentAction(
  actorId: string,
  companyId: string,
  courierId: string,
  action: "remove_from_partner" | "release_shop",
) {
  const input = { action };
  const company = await withDbRetry(() =>
    prisma.courierCompany.findUniqueOrThrow({ where: { id: companyId }, select: { legalName: true } }),
  );
  const courier = await withDbRetry(() =>
    prisma.courier.findFirst({
      where: { id: courierId, companyId },
      select: { id: true, userId: true, shopId: true },
    }),
  );
  if (!courier) throw new PeopleError("Livreur introuvable dans ce partenaire", 404, "NOT_FOUND");

  if (input.action === "release_shop" && !courier.shopId) {
    throw new PeopleError("Ce livreur n'est affecté à aucune boutique", 409, "NOT_ASSIGNED");
  }
  // Conditionnel : rien ne change si le livreur a quitté le partenaire entre-temps.
  const result = await withDbRetry(() =>
    prisma.courier.updateMany({
      where: { id: courierId, companyId },
      data: input.action === "remove_from_partner" ? { companyId: null } : { shopId: null },
    }),
  );
  if (result.count === 0) throw new PeopleError("Livreur introuvable dans ce partenaire", 404, "NOT_FOUND");
  const ongoing = await withDbRetry(() =>
    prisma.order.count({
      where: {
        courierId,
        status: { in: ["PAID", "ASSIGNED", "FULFILLING", "OUT_FOR_DELIVERY", "AWAITING_CONFIRM"] },
      },
    }),
  );
  audit(`partner.courier_${input.action}`, actorId, {
    companyId,
    courierId,
    previousShopId: courier.shopId,
    ongoing,
  });
  if (input.action === "remove_from_partner") {
    await notifyCourier(
      courier.userId,
      "partner.courier_removed",
      "Fin de collaboration",
      `${company.legalName} vous a retiré de sa flotte. Votre compte et votre historique restent intacts.`,
      `${companyId}:${courierId}:${Date.now()}`,
    );
  } else {
    await notifyCourier(
      courier.userId,
      "partner.courier_released",
      "Nouvelle affectation",
      "Vous n'êtes plus affecté à une boutique : vous recevez les courses de toute la plateforme.",
      `${courierId}:${Date.now()}`,
    );
  }
  return { ongoing };
}
