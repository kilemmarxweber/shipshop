/**
 * Admin des types de Business : l'équipe ajoute un type, change ses champs, le
 * désactive ou le réactive (jamais supprimé : des boutiques le portent). Un
 * type désactivé masque ses Business et leurs articles (lib/shop-open).
 */
import { z } from "zod";
import { BUSINESS_TYPE_SELECT, BusinessInputError, businessTypePublic } from "@/lib/business/business.server";
import {
  businessFieldsSchema,
  businessTypeId,
  cleanMainCategories,
  MAIN_CATEGORIES_MAX,
  SECTOR_IDS,
} from "@/lib/business/fields";
import { prisma, withDbRetry } from "@/lib/prisma";

const typeFields = {
  label: z.string().trim().min(2).max(60),
  sector: z.enum(SECTOR_IDS),
  description: z.string().trim().max(160).nullable().optional(),
  icon: z
    .string()
    .trim()
    .regex(/^[a-z0-9-]{2,60}$/, "Icône inconnue")
    .optional(),
  keywords: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
  sortOrder: z.number().int().min(0).max(100_000).optional(),
  popular: z.boolean().optional(),
  isActive: z.boolean().optional(),
  requiresVerification: z.boolean().optional(),
  fields: businessFieldsSchema.optional(),
  defaultCategories: z.array(z.string().max(40)).max(MAIN_CATEGORIES_MAX).optional(),
};

export const createTypeSchema = z.object({
  ...typeFields,
  /** Identifiant voulu ; sinon tiré du nom. */
  id: z
    .string()
    .trim()
    .regex(/^[a-z0-9][a-z0-9-]{1,39}$/, "Identifiant : minuscules, chiffres et tirets")
    .optional(),
  /** Reprend les champs d'un type existant (« Restaurant » pour un « Maquis »). */
  copyFieldsFrom: z.string().max(60).optional(),
});

export const updateTypeSchema = z.object(typeFields).partial();

function categories(list: string[] | undefined) {
  if (list === undefined) return undefined;
  const clean = cleanMainCategories(list);
  if (!clean) throw new BusinessInputError("Catégorie d’articles inconnue");
  return clean;
}

/** Articles en vente par type de Business (`null` : boutiques sans type). */
async function activeProductsByType() {
  const rows = await withDbRetry(
    () => prisma.$queryRaw<{ type: string | null; products: number }[]>`
      SELECT s."businessTypeId" AS type, COUNT(*)::int AS products
      FROM "product" p JOIN "shop" s ON s."id" = p."shopId"
      WHERE p."status" = 'ACTIVE'
      GROUP BY s."businessTypeId"`,
  );
  return new Map(rows.map((row) => [row.type, row.products]));
}

export async function listAdminBusinessTypes() {
  const [rows, products] = await Promise.all([
    withDbRetry(() =>
      prisma.businessType.findMany({
        orderBy: [{ sector: "asc" }, { sortOrder: "asc" }, { label: "asc" }],
        select: { ...BUSINESS_TYPE_SELECT, _count: { select: { shops: true } } },
      }),
    ),
    activeProductsByType(),
  ]);
  return rows.map(({ _count, ...row }) => ({
    ...businessTypePublic(row),
    shopCount: _count.shops,
    productCount: products.get(row.id) ?? 0,
  }));
}

/** Boutiques sans type : aucun interrupteur ne les masque, l'écran le dit. */
export async function untypedShopCount() {
  return withDbRetry(() => prisma.shop.count({ where: { businessTypeId: null } }));
}

export async function createBusinessType(input: z.infer<typeof createTypeSchema>) {
  const id = input.id ?? businessTypeId(input.label);
  if (id.length < 2) throw new BusinessInputError("Donne un nom avec au moins deux lettres");
  const [clash, source, last] = await Promise.all([
    withDbRetry(() => prisma.businessType.findUnique({ where: { id }, select: { label: true } })),
    input.copyFieldsFrom
      ? withDbRetry(() =>
          prisma.businessType.findUnique({ where: { id: input.copyFieldsFrom }, select: { fields: true } }),
        )
      : Promise.resolve(null),
    withDbRetry(() =>
      prisma.businessType.findFirst({
        where: { sector: input.sector },
        orderBy: { sortOrder: "desc" },
        select: { sortOrder: true },
      }),
    ),
  ]);
  if (clash) throw new BusinessInputError(`Ce type existe déjà : « ${clash.label} »`, "TYPE_EXISTS", 409);
  if (input.copyFieldsFrom && !source) throw new BusinessInputError("Type à copier introuvable");

  const row = await withDbRetry(() =>
    prisma.businessType.create({
      data: {
        id,
        label: input.label,
        sector: input.sector,
        description: input.description ?? null,
        icon: input.icon ?? "storefront-outline",
        keywords: input.keywords ?? [],
        sortOrder: input.sortOrder ?? (last?.sortOrder ?? 0) + 10,
        popular: input.popular ?? false,
        isActive: input.isActive ?? true,
        requiresVerification: input.requiresVerification ?? false,
        fields: input.fields ?? (source?.fields as object | undefined) ?? [],
        defaultCategories: categories(input.defaultCategories) ?? [],
      },
      select: BUSINESS_TYPE_SELECT,
    }),
  );
  return businessTypePublic(row);
}

/**
 * Modification d'un type. Activer la vérification ne ferme pas les boutiques
 * déjà ouvertes : elle vaut pour les prochaines créations.
 */
export async function updateBusinessType(id: string, input: z.infer<typeof updateTypeSchema>) {
  const exists = await withDbRetry(() => prisma.businessType.findUnique({ where: { id }, select: { id: true } }));
  if (!exists) throw new BusinessInputError("Type introuvable", "NOT_FOUND", 404);
  const { defaultCategories, fields, ...rest } = input;
  const row = await withDbRetry(() =>
    prisma.businessType.update({
      where: { id },
      data: {
        ...rest,
        ...(fields !== undefined ? { fields } : {}),
        ...(defaultCategories !== undefined ? { defaultCategories: categories(defaultCategories) } : {}),
      },
      select: BUSINESS_TYPE_SELECT,
    }),
  );
  return businessTypePublic(row);
}

export const VERIFICATION_FILTERS = ["PENDING", "REJECTED", "APPROVED"] as const;

/** Dossiers à revoir (ou déjà revus), avec les pièces justificatives. */
export async function listVerifications(status: (typeof VERIFICATION_FILTERS)[number]) {
  const rows = await withDbRetry(() =>
    prisma.shop.findMany({
      where: { verification: status },
      orderBy: status === "PENDING" ? { verificationSubmittedAt: "asc" } : { verificationReviewedAt: "desc" },
      take: 100,
      select: {
        id: true,
        name: true,
        slug: true,
        logoUrl: true,
        coverUrl: true,
        description: true,
        createdAt: true,
        isActive: true,
        suspendedAt: true,
        verification: true,
        verificationNote: true,
        verificationSubmittedAt: true,
        verificationReviewedAt: true,
        businessInfo: true,
        commune: true,
        address: true,
        city: { select: { name: true } },
        businessType: { select: BUSINESS_TYPE_SELECT },
        owner: { select: { id: true, name: true, phone: true, sellerKyc: { select: { status: true } } } },
      },
    }),
  );
  return rows.map(({ businessType, owner, ...row }) => ({
    ...row,
    businessType: businessType ? businessTypePublic(businessType) : null,
    owner: owner ? { id: owner.id, name: owner.name, phone: owner.phone, kycStatus: owner.sellerKyc?.status ?? "NONE" } : null,
  }));
}
