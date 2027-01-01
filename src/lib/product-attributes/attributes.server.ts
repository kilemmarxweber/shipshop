import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import { CATEGORIES } from "@/lib/categories";
import { prisma, withDbRetry } from "@/lib/prisma";
import {
  attributeLines,
  attributesErrorMessage,
  categorySchemaInput,
  readAttributeValues,
  readCategorySchema,
  validateAttributes,
  type AttributeLine,
  type CategorySchemaInput,
} from "./fields";
import { currentBrandJson } from "@/lib/brand";

type Db = PrismaClient | Prisma.TransactionClient;

export type CategorySchemaView = ReturnType<typeof readCategorySchema> & {
  category: string;
  version: number;
};

function view(row: { category: string; version: number; fields: unknown; sizes: unknown; colors: boolean }) {
  return { category: row.category, version: row.version, ...readCategorySchema({ ...row, fields: currentBrandJson(row.fields) }) } satisfies CategorySchemaView;
}

/** Dernière version de chaque catégorie. */
export async function listCurrentSchemas(db: Db = prisma): Promise<CategorySchemaView[]> {
  const rows = await withDbRetry(() =>
    db.categoryAttributeSchema.findMany({
      orderBy: [{ category: "asc" }, { version: "desc" }],
      distinct: ["category"],
    }),
  );
  return rows.map(view);
}

export async function currentSchema(category: string, db: Db = prisma) {
  const row = await db.categoryAttributeSchema.findFirst({
    where: { category },
    orderBy: { version: "desc" },
  });
  return row ? view(row) : null;
}

export class AttributesInputError extends Error {
  readonly code = "ATTRIBUTES_INVALID";
  readonly status = 400;
  constructor(
    message: string,
    readonly fieldErrors: Record<string, string>,
  ) {
    super(message);
  }
}

export function attributesErrorBody(error: AttributesInputError) {
  return { error: error.message, code: error.code, fieldErrors: error.fieldErrors };
}

/**
 * Caractéristiques à enregistrer pour un article de cette catégorie.
 * `input` absent (anciennes applications) : rien n'est imposé, l'article
 * est seulement rattaché à la version en cours.
 */
export async function productAttributesData(
  category: string,
  input: unknown,
  db: Db = prisma,
): Promise<{ attributes: Prisma.InputJsonValue; attributesVersion: number | null }> {
  const schema = await currentSchema(category, db);
  if (!schema) return { attributes: {}, attributesVersion: null };
  if (input === undefined) return { attributes: {}, attributesVersion: schema.version };
  const { values, errors } = validateAttributes(schema.fields, input);
  const message = attributesErrorMessage(errors);
  if (message) throw new AttributesInputError(message, errors);
  return { attributes: values as Prisma.InputJsonValue, attributesVersion: schema.version };
}

/**
 * Ce qui change sur un article modifié. Rien si ni les caractéristiques ni la
 * catégorie ne changent : un ancien article reste tel quel.
 */
export async function productAttributesUpdate(
  existing: { category: string },
  nextCategory: string,
  input: unknown,
  db: Db = prisma,
) {
  if (input !== undefined) return productAttributesData(nextCategory, input, db);
  if (nextCategory !== existing.category) return productAttributesData(nextCategory, undefined, db);
  return {};
}

export type ProductAttributeView = {
  /** Caractéristiques à montrer sur la fiche, dans l'ordre. */
  attributeLines: AttributeLine[];
  /** Titre des tailles côté acheteur (« Pointure ») ; null : « Taille ». */
  sizeLabel: string | null;
};

/** Fiche produit : lue avec la version qui a servi à remplir l'article. */
export async function productAttributeView(product: {
  category: string;
  attributes: unknown;
  attributesVersion: number | null;
}): Promise<ProductAttributeView> {
  if (product.attributesVersion == null) return { attributeLines: [], sizeLabel: null };
  const row = await withDbRetry(() =>
    prisma.categoryAttributeSchema.findUnique({
      where: {
        category_version: { category: product.category, version: product.attributesVersion! },
      },
    }),
  );
  if (!row) return { attributeLines: [], sizeLabel: null };
  const schema = readCategorySchema(row);
  return {
    attributeLines: attributeLines(schema.fields, readAttributeValues(product.attributes)),
    sizeLabel: schema.sizes?.one ?? null,
  };
}

/* ─── Équipe Kuetu Shop ─────────────────────────────────────────────── */

const KNOWN = new Set<string>(CATEGORIES.map((item) => item.id));

export async function listAdminSchemas() {
  const [current, counts, versions] = await Promise.all([
    listCurrentSchemas(),
    withDbRetry(() =>
      prisma.product.groupBy({
        by: ["category"],
        where: { category: { in: [...KNOWN] } },
        _count: { _all: true },
      }),
    ),
    withDbRetry(() =>
      prisma.product.groupBy({
        by: ["category"],
        where: { category: { in: [...KNOWN] }, attributesVersion: { not: null } },
        _count: { _all: true },
      }),
    ),
  ]);
  const byCategory = new Map(current.map((item) => [item.category, item]));
  return CATEGORIES.map(({ id, label }) => ({
    category: id,
    label,
    schema: byCategory.get(id) ?? { category: id, version: 0, fields: [], sizes: null, colors: true },
    products: counts.find((row) => row.category === id)?._count._all ?? 0,
    withAttributes: versions.find((row) => row.category === id)?._count._all ?? 0,
  }));
}

export class SchemaSaveError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string,
  ) {
    super(message);
  }
}

/** Comparaison sans tenir compte de l'ordre des clés (JSONB le change). */
function stable(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([, item]) => item !== undefined)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, item]) => [key, stable(item)]),
    );
  }
  return value;
}
const same = (a: unknown, b: unknown) => JSON.stringify(stable(a)) === JSON.stringify(stable(b));

/**
 * Nouvelle version des attributs d'une catégorie (l'ancienne reste pour les
 * articles déjà remplis). Rien n'est créé si rien ne change.
 */
export async function saveCategorySchema(category: string, input: unknown, userId: string) {
  if (!KNOWN.has(category)) throw new SchemaSaveError("Catégorie inconnue", 404, "NOT_FOUND");
  const parsed = categorySchemaInput.safeParse(input);
  if (!parsed.success) {
    throw new SchemaSaveError(parsed.error.issues[0]?.message ?? "Attributs invalides", 400, "INVALID");
  }
  const next: CategorySchemaInput = parsed.data;
  const current = await currentSchema(category);
  if (
    current &&
    same(current.fields, next.fields) &&
    same(current.sizes, next.sizes) &&
    current.colors === next.colors
  ) {
    return { schema: current, changed: false };
  }
  try {
    const row = await prisma.categoryAttributeSchema.create({
      data: {
        category,
        version: (current?.version ?? 0) + 1,
        fields: next.fields as Prisma.InputJsonValue,
        sizes: next.sizes ?? undefined,
        colors: next.colors,
        createdById: userId,
      },
    });
    return { schema: view(row), changed: true };
  } catch (error) {
    if ((error as { code?: string }).code === "P2002") {
      throw new SchemaSaveError("Modifié en même temps par quelqu'un d'autre : recharge la page", 409, "CONFLICT");
    }
    throw error;
  }
}
