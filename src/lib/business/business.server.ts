/**
 * Types de Business côté serveur : lecture des types, données de création et
 * de modification d'un établissement, revue par l'équipe Kuetu Shop.
 *
 * La publication reste `isActive` : un établissement soumis à vérification
 * (pharmacie…) est créé fermé et n'ouvre qu'une fois validé. Toutes les
 * listes publiques et le paiement le refusent déjà quand il est fermé.
 */
import { NextResponse } from "next/server";
import { z } from "zod";
import type { Prisma } from "@/generated/prisma/client";
import {
  businessInfoErrorMessage,
  businessStatus,
  cleanMainCategories,
  MAIN_CATEGORIES_MAX,
  parseBusinessFields,
  publicBusinessInfo,
  readBusinessInfo,
  validateBusinessInfo,
  type BusinessField,
  type BusinessInfo,
} from "@/lib/business/fields";
import { platformUserIds, scheduleNotice, sendImportant } from "@/lib/notify/order-notices";
import { prisma, withDbRetry } from "@/lib/prisma";
import { isPublicUploadPath } from "@/lib/upload-url";
import { typeDisabled } from "@/lib/shop-open";
import { trustWords } from "@/lib/business/shop-words";
import { currentBrandJson } from "@/lib/brand";

export const BUSINESS_TYPE_SELECT = {
  id: true,
  sector: true,
  label: true,
  description: true,
  icon: true,
  keywords: true,
  sortOrder: true,
  popular: true,
  isActive: true,
  requiresVerification: true,
  fields: true,
  defaultCategories: true,
} as const satisfies Prisma.BusinessTypeSelect;

type BusinessTypeRow = Prisma.BusinessTypeGetPayload<{ select: typeof BUSINESS_TYPE_SELECT }>;

/** Type tel que l'app et le site le lisent : champs déjà contrôlés. */
export function businessTypePublic(row: BusinessTypeRow) {
  return { ...row, fields: parseBusinessFields(currentBrandJson(row.fields)) };
}

export async function listBusinessTypes(options: { all?: boolean } = {}) {
  const rows = await withDbRetry(() =>
    prisma.businessType.findMany({
      where: options.all ? {} : { isActive: true },
      orderBy: [{ sortOrder: "asc" }, { label: "asc" }],
      select: BUSINESS_TYPE_SELECT,
    }),
  );
  return rows.map(businessTypePublic);
}

/** Petit résumé du type, joint aux boutiques. */
export const SHOP_BUSINESS_TYPE_SELECT = {
  id: true,
  sector: true,
  label: true,
  icon: true,
  requiresVerification: true,
  fields: true,
  isActive: true,
} as const satisfies Prisma.BusinessTypeSelect;

/** Champs Business d'une boutique lue avec `businessType: { select: SHOP_BUSINESS_TYPE_SELECT }`. */
export function shopBusinessView(
  shop: {
    isActive: boolean;
    suspendedAt?: Date | null;
    verification: string;
    verificationNote?: string | null;
    businessInfo: unknown;
    businessType?: (Omit<BusinessTypeRow, "description" | "keywords" | "sortOrder" | "popular" | "defaultCategories">) | null;
  },
  options: { full: boolean },
) {
  const fields = parseBusinessFields(shop.businessType?.fields);
  const info = readBusinessInfo(shop.businessInfo);
  const type = shop.businessType
    ? {
        id: shop.businessType.id,
        sector: shop.businessType.sector,
        label: shop.businessType.label,
        icon: shop.businessType.icon,
        requiresVerification: shop.businessType.requiresVerification,
        ...(options.full ? { fields } : {}),
      }
    : null;
  const off = typeDisabled(shop);
  const status = businessStatus(shop);
  return {
    businessType: type,
    businessInfo: options.full ? info : publicBusinessInfo(fields, info),
    // « SUSPENDED » : les anciennes versions de l'app le savent déjà ; `typeDisabled` dit pourquoi.
    businessStatus: off && status === "ACTIVE" ? ("SUSPENDED" as const) : status,
    ...(off ? { typeDisabled: true } : {}),
    ...(options.full ? { verificationNote: shop.verificationNote ?? null } : {}),
  };
}

/** Champs Business acceptés à la création et à la modification. */
export const businessBodySchema = z.object({
  businessTypeId: z.string().min(1).max(60).optional(),
  businessInfo: z.record(z.string(), z.unknown()).optional(),
  mainCategories: z.array(z.string().max(40)).max(MAIN_CATEGORIES_MAX * 2).optional(),
  coverUrl: z.string().min(1).max(500).optional().nullable(),
});
export type BusinessBody = z.infer<typeof businessBodySchema>;

export class BusinessInputError extends Error {
  constructor(
    message: string,
    readonly code = "BUSINESS_INVALID",
    readonly status = 400,
    readonly fieldErrors?: Record<string, string>,
  ) {
    super(message);
  }
}

/** Réponse HTTP d'une erreur Business, ou null si ce n'en est pas une. */
export function businessErrorResponse(error: unknown) {
  if (!(error instanceof BusinessInputError)) return null;
  return NextResponse.json(
    { error: error.message, code: error.code, ...(error.fieldErrors ? { fieldErrors: error.fieldErrors } : {}) },
    { status: error.status },
  );
}

function checkInfo(fields: BusinessField[], input: unknown): BusinessInfo {
  const { info, errors } = validateBusinessInfo(fields, input, isPublicUploadPath);
  if (Object.keys(errors).length) {
    throw new BusinessInputError(businessInfoErrorMessage(fields, errors), "BUSINESS_INFO_INVALID", 400, errors);
  }
  return info;
}

function checkCover(coverUrl: string | null | undefined) {
  const value = coverUrl?.trim() || null;
  if (value && !isPublicUploadPath(value)) throw new BusinessInputError("Image de couverture invalide");
  return value;
}

function checkCategories(input: string[] | undefined) {
  const list = cleanMainCategories(input);
  if (!list) throw new BusinessInputError("Catégorie d’articles inconnue");
  return list;
}

async function activeType(id: string) {
  const type = await withDbRetry(() =>
    prisma.businessType.findUnique({ where: { id }, select: BUSINESS_TYPE_SELECT }),
  );
  if (!type || !type.isActive) {
    throw new BusinessInputError("Type d’établissement inconnu", "BUSINESS_TYPE_UNKNOWN");
  }
  return type;
}

/**
 * Données à ajouter à `prisma.shop.create`. Sans type (anciennes versions de
 * l'app, site) : boutique ouverte tout de suite, comme avant.
 */
export async function businessCreateData(body: BusinessBody) {
  const coverUrl = checkCover(body.coverUrl);
  const mainCategories = checkCategories(body.mainCategories);
  if (!body.businessTypeId) {
    return { data: { coverUrl, mainCategories }, pending: false };
  }
  const type = await activeType(body.businessTypeId);
  const businessInfo = checkInfo(parseBusinessFields(type.fields), body.businessInfo);
  const pending = type.requiresVerification;
  return {
    data: {
      businessTypeId: type.id,
      businessInfo,
      coverUrl,
      mainCategories: mainCategories.length ? mainCategories : type.defaultCategories.slice(0, MAIN_CATEGORIES_MAX),
      ...(pending
        ? { verification: "PENDING" as const, verificationSubmittedAt: new Date(), isActive: false }
        : {}),
    },
    pending,
  };
}

type ShopForUpdate = {
  id: string;
  businessTypeId: string | null;
  businessInfo: unknown;
  verification: string;
};

/**
 * Données à ajouter à `prisma.shop.update` (page « Mes boutiques »).
 * - Passer à un type vérifié (pharmacie…) se fait en créant un nouveau
 *   Business : une boutique ouverte ne ferme pas pour un changement de type.
 * - Un dossier refusé, corrigé, repart en vérification.
 * - Une fois vérifiées, les informations ne changent plus sans l'équipe.
 */
export async function businessUpdateData(shop: ShopForUpdate, body: BusinessBody) {
  const data: Prisma.ShopUncheckedUpdateInput = {};
  if (body.coverUrl !== undefined) data.coverUrl = checkCover(body.coverUrl);
  if (body.mainCategories !== undefined) data.mainCategories = checkCategories(body.mainCategories);

  const typeChanged = body.businessTypeId !== undefined && body.businessTypeId !== shop.businessTypeId;
  if (!typeChanged && body.businessInfo === undefined) return { data, resubmitted: false };

  const waiting = shop.verification === "PENDING" || shop.verification === "REJECTED";
  let type: BusinessTypeRow | null = null;
  if (typeChanged && shop.businessTypeId) {
    // En changer pour réapparaître contournerait la décision de l'équipe.
    const current = await withDbRetry(() =>
      prisma.businessType.findUnique({ where: { id: shop.businessTypeId! }, select: { isActive: true } }),
    );
    if (current && !current.isActive) {
      throw new BusinessInputError(
        "Ce type de commerce est désactivé sur Kuetu Shop : celui de ce Business ne change pas. Contacte l’équipe.",
        "BUSINESS_TYPE_DISABLED",
        409,
      );
    }
  }
  if (typeChanged) {
    if (waiting) {
      throw new BusinessInputError(
        "Ce Business attend sa vérification : son type ne change pas. Corrige le dossier, ou crée un autre Business.",
        "BUSINESS_TYPE_LOCKED",
        409,
      );
    }
    type = await activeType(body.businessTypeId!);
    if (type.requiresVerification) {
      throw new BusinessInputError(
        `Un établissement « ${type.label} » est vérifié avant d’ouvrir : crée-le comme un nouveau Business.`,
        "BUSINESS_VERIFY_NEW",
        409,
      );
    }
    data.businessTypeId = type.id;
  } else if (shop.businessTypeId) {
    type = await withDbRetry(() =>
      prisma.businessType.findUnique({ where: { id: shop.businessTypeId! }, select: BUSINESS_TYPE_SELECT }),
    );
  }

  if (!typeChanged && type?.requiresVerification && shop.verification === "APPROVED") {
    throw new BusinessInputError(
      "Ces informations ont été vérifiées par Kuetu Shop : contacte l’équipe pour les modifier.",
      "BUSINESS_INFO_LOCKED",
      409,
    );
  }

  const fields = parseBusinessFields(type?.fields);
  data.businessInfo = checkInfo(fields, body.businessInfo ?? readBusinessInfo(shop.businessInfo));

  const resubmitted = shop.verification === "REJECTED" && Boolean(type?.requiresVerification);
  if (resubmitted) {
    data.verification = "PENDING";
    data.verificationSubmittedAt = new Date();
    data.verificationNote = null;
  }
  return { data, resubmitted };
}

/** L'équipe est prévenue qu'un Business attend sa vérification. */
export function noticeBusinessSubmitted(shop: { id: string; name: string }, at: Date) {
  scheduleNotice("business-submitted", async () => {
    const team = await platformUserIds();
    await sendImportant(team, {
      eventType: "business_submitted",
      category: "shops",
      priority: "high",
      title: "Business à vérifier",
      body: `« ${shop.name} » attend la vérification de ses documents.`,
      href: "/shops/admin/business",
      dedupeKey: `business-submitted:${shop.id}:${at.getTime()}`,
    });
  });
}

export const REVIEW_ACTIONS = ["APPROVE", "REJECT"] as const;
export type ReviewAction = (typeof REVIEW_ACTIONS)[number];

/**
 * Décision de l'équipe. Valider ouvre le Business (sauf s'il est suspendu pour
 * une autre raison) ; refuser le ferme, avec un motif montré au vendeur. Un
 * Business validé peut être refusé plus tard (licence retirée).
 */
export async function reviewBusiness(input: {
  shopId: string;
  reviewerId: string;
  action: ReviewAction;
  note?: string | null;
}) {
  const note = input.note?.trim() || null;
  if (input.action === "REJECT" && !note) {
    throw new BusinessInputError("Indique le motif du refus : le vendeur le verra.", "REVIEW_NOTE_REQUIRED");
  }
  const shop = await withDbRetry(() =>
    prisma.shop.findUnique({
      where: { id: input.shopId },
      select: {
        id: true,
        name: true,
        ownerUserId: true,
        verification: true,
        suspendedAt: true,
        businessType: { select: { id: true, label: true, isActive: true } },
      },
    }),
  );
  if (!shop) throw new BusinessInputError("Business introuvable", "NOT_FOUND", 404);

  const from = input.action === "APPROVE" ? (["PENDING", "REJECTED"] as const) : (["PENDING", "APPROVED"] as const);
  if (!(from as readonly string[]).includes(shop.verification)) {
    throw new BusinessInputError(
      input.action === "APPROVE" ? "Ce Business n’attend pas de validation." : "Ce Business n’a rien à refuser.",
      "REVIEW_STATE",
      409,
    );
  }

  const now = new Date();
  const updated = await withDbRetry(() =>
    prisma.shop.updateMany({
      // Deux membres de l'équipe en même temps : une seule décision passe.
      where: { id: shop.id, verification: { in: [...from] } },
      data:
        input.action === "APPROVE"
          ? {
              verification: "APPROVED",
              verificationNote: null,
              verificationReviewedAt: now,
              verificationReviewedById: input.reviewerId,
              ...(shop.suspendedAt ? {} : { isActive: true }),
            }
          : {
              verification: "REJECTED",
              verificationNote: note,
              verificationReviewedAt: now,
              verificationReviewedById: input.reviewerId,
              isActive: false,
            },
    }),
  );
  if (updated.count === 0) {
    throw new BusinessInputError("Ce dossier vient d’être traité par quelqu’un d’autre.", "REVIEW_STATE", 409);
  }

  if (shop.ownerUserId) {
    const ownerId = shop.ownerUserId;
    const words = trustWords(shop.businessType);
    scheduleNotice("business-reviewed", () =>
      sendImportant([ownerId], {
        eventType: input.action === "APPROVE" ? "business_approved" : "business_rejected",
        category: "shops",
        priority: "high",
        title: input.action === "APPROVE" ? words.verifiedShort : "Vérification refusée",
        body:
          input.action === "REJECT"
            ? `« ${shop.name} » : ${note}. Corrige le dossier depuis Mes Business.`
            : shop.suspendedAt
              ? `${words.named(shop.name)}. Réouverture quand la suspension sera levée.`
              : typeDisabled(shop)
                ? `${words.named(shop.name)}. Ce type de commerce est désactivé pour le moment.`
                : `${words.named(shop.name)} : tu peux publier tes articles.`,
        href: "/shops",
        dedupeKey: `business-reviewed:${shop.id}:${now.getTime()}`,
      }),
    );
  }

  return withDbRetry(() =>
    prisma.shop.findUniqueOrThrow({
      where: { id: shop.id },
      select: { id: true, isActive: true, verification: true, verificationNote: true, suspendedAt: true },
    }),
  );
}
