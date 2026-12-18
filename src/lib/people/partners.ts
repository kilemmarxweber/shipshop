/**
 * Partenaires de livraison — écritures. L'appelant a déjà vérifié l'accès
 * (`partnerAccess`) ; chaque fonction re-vérifie que le livreur ou le
 * responsable appartient bien au partenaire visé (pas d'IDOR par l'identifiant).
 *
 * Rien n'est supprimé : retirer un livreur ne touche ni son compte ni ses
 * courses ; terminer un partenariat garde livreurs et historique.
 */
import { z } from "zod";
import { normalizeAccountPhone } from "@/lib/phone";
import { enqueueNotificationSafe } from "@/lib/notify/engine";
import { canTransition, partnerStatus, type PartnerAction } from "@/lib/people/partner-status";
import { prisma, withDbRetry } from "@/lib/prisma";
import { logSecurityEvent } from "@/lib/security/security-events";
import { isPublicUploadPath } from "@/lib/upload-url";

/** Kinshasa centre : position de départ d'un livreur sans zone. */
const DEFAULT_POSITION = { lat: -4.305, lng: 15.311 };

export class PeopleError extends Error {
  constructor(
    message: string,
    public status: number,
    public code: string,
    public extra?: Record<string, unknown>,
  ) {
    super(message);
  }
}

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

/** Champs qu'un partenaire modifie lui-même. */
export const partnerInfoSchema = z
  .object({
    contactName: optionalText(120),
    phone: phone.nullish(),
    email,
    address: optionalText(240),
    coverage: optionalText(500),
    logoUrl,
  })
  .strict()
  .partial();

/** + champs légaux, réservés à l'équipe ShipShop. */
export const partnerAdminSchema = partnerInfoSchema
  .extend({
    legalName: text(160).min(2),
    rccm: optionalText(80),
    idnat: optionalText(80),
  })
  .strict()
  .partial();

export const createPartnerSchema = partnerAdminSchema.required({ legalName: true }).extend({
  /** Compte ShipShop du premier responsable (numéro du compte). */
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
    address: text(240).min(3),
    zoneId: z.string().trim().max(40).nullish(),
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
    address: text(240).min(3),
    zoneId: z.string().trim().max(40).nullable(),
    isAvailable: z.boolean(),
  })
  .strict()
  .partial();

export const courierActionSchema = z
  .object({ action: z.enum(["remove_from_partner", "release_shop"]) })
  .strict();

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
  const { managerPhone, ...fields } = input;
  const manager = managerPhone
    ? await withDbRetry(() =>
        prisma.user.findUnique({ where: { phone: managerPhone }, select: { id: true, name: true } }),
      )
    : null;
  if (managerPhone && !manager) {
    throw new PeopleError("Aucun compte ShipShop avec ce numéro", 404, "MANAGER_NOT_FOUND");
  }
  const company = await prisma.$transaction(async (tx) => {
    const created = await tx.courierCompany.create({
      data: { ...fields, legalName: fields.legalName },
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
  const company = await withDbRetry(() =>
    prisma.courierCompany.update({ where: { id: companyId }, data }),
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
    body: `Vous gérez désormais les livreurs de ${name} dans ShipShop.`,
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
  if (!user) throw new PeopleError("Aucun compte ShipShop avec ce numéro", 404, "USER_NOT_FOUND");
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

/** Retire l'accès à l'espace partenaire ; le compte ShipShop reste intact. */
export async function removePartnerMember(actorId: string, companyId: string, memberId: string) {
  const result = await withDbRetry(() =>
    prisma.courierCompanyMember.deleteMany({ where: { id: memberId, companyId } }),
  );
  if (result.count === 0) throw new PeopleError("Responsable introuvable", 404, "NOT_FOUND");
  audit("partner.member_removed", actorId, { companyId, memberId });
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
  const zone = input.zoneId
    ? await withDbRetry(() =>
        prisma.deliveryZone.findUnique({
          where: { id: input.zoneId! },
          select: { id: true, centerLat: true, centerLng: true },
        }),
      )
    : null;
  if (input.zoneId && !zone) throw new PeopleError("Zone inconnue", 400, "BAD_ZONE");

  const result = await prisma.$transaction(async (tx) => {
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
        throw new PeopleError("Ce livreur est suspendu par ShipShop", 409, "COURIER_SUSPENDED");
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
      return { courierId: existing.id, userId: existing.userId, attached: true };
    }

    // Compte ShipShop du livreur (même numéro) : lié s'il n'est pas déjà livreur.
    const account = await tx.user.findUnique({
      where: { phone: input.phone },
      select: { id: true, courierProfile: { select: { id: true } } },
    });
    const userId = account && !account.courierProfile ? account.id : null;
    const created = await tx.courier.create({
      data: {
        name: fullName(input),
        firstName: input.firstName,
        lastName: input.lastName,
        postnom: input.postnom,
        phone: input.phone,
        email: input.email,
        address: input.address,
        zoneId: zone?.id ?? null,
        lat: zone?.centerLat ?? DEFAULT_POSITION.lat,
        lng: zone?.centerLng ?? DEFAULT_POSITION.lng,
        companyId,
        userId,
        isAvailable: true,
      },
      select: { id: true },
    });
    return { courierId: created.id, userId, attached: false };
  });

  audit("partner.courier_added", actorId, { companyId, ...result });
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
    prisma.courier.findFirst({ where: { id: courierId, companyId } }),
  );
  if (!courier) throw new PeopleError("Livreur introuvable dans ce partenaire", 404, "NOT_FOUND");
  if (input.isAvailable === true && courier.archivedAt) {
    throw new PeopleError("Livreur suspendu par ShipShop", 409, "COURIER_SUSPENDED");
  }
  let zone: { id: string } | null | undefined;
  if (input.zoneId) {
    zone = await withDbRetry(() =>
      prisma.deliveryZone.findUnique({ where: { id: input.zoneId! }, select: { id: true } }),
    );
    if (!zone) throw new PeopleError("Zone inconnue", 400, "BAD_ZONE");
  }
  const names = {
    firstName: input.firstName ?? courier.firstName ?? "",
    lastName: input.lastName ?? courier.lastName ?? "",
    postnom: input.postnom === undefined ? courier.postnom : input.postnom,
  };
  const renamed =
    input.firstName !== undefined || input.lastName !== undefined || input.postnom !== undefined;
  const updated = await withDbRetry(() =>
    prisma.courier.update({
      where: { id: courierId },
      data: {
        ...input,
        ...(renamed && names.firstName && names.lastName ? { name: fullName(names) } : {}),
      },
    }),
  );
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

export async function partnerCourierAction(
  actorId: string,
  companyId: string,
  courierId: string,
  input: z.infer<typeof courierActionSchema>,
) {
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
