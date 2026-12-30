/**
 * Types de Business : secteurs, champs propres à chaque type et statut d'un
 * établissement. Règles pures (testées sans base) ; la liste des types est en
 * base (`business_type`), modifiable depuis l'admin.
 */
import { z } from "zod";
import { CATEGORIES } from "@/lib/categories";

export const BUSINESS_SECTORS = [
  { id: "COMMERCE", label: "Commerce" },
  { id: "FOOD", label: "Restauration et alimentation" },
  { id: "HEALTH", label: "Santé" },
  { id: "OTHER", label: "Autres commerces" },
] as const;

export type BusinessSector = (typeof BUSINESS_SECTORS)[number]["id"];
export const SECTOR_IDS = BUSINESS_SECTORS.map((sector) => sector.id) as [BusinessSector, ...BusinessSector[]];

export const FIELD_TYPES = ["text", "textarea", "choice", "multi", "toggle", "photo"] as const;
export type BusinessFieldType = (typeof FIELD_TYPES)[number];

const TEXT_MAX: Record<"text" | "textarea", number> = { text: 120, textarea: 600 };

export const businessFieldSchema = z
  .object({
    key: z.string().regex(/^[a-z][a-zA-Z0-9]{1,39}$/, "Clé : lettres et chiffres, sans espace"),
    label: z.string().trim().min(2).max(80),
    type: z.enum(FIELD_TYPES),
    required: z.boolean().optional(),
    options: z.array(z.string().trim().min(1).max(60)).max(30).optional(),
    placeholder: z.string().max(120).optional(),
    hint: z.string().max(240).optional(),
    max: z.number().int().min(1).max(2000).optional(),
    /** Vu seulement par le vendeur et l'équipe (pièces justificatives). */
    private: z.boolean().optional(),
  })
  .superRefine((field, ctx) => {
    if ((field.type === "choice" || field.type === "multi") && !field.options?.length) {
      ctx.addIssue({ code: "custom", message: "Ajoute au moins un choix", path: ["options"] });
    }
  });

export type BusinessField = z.infer<typeof businessFieldSchema>;

/** Liste saisie dans l'admin : clés uniques. */
export const businessFieldsSchema = z
  .array(businessFieldSchema)
  .max(20)
  .superRefine((fields, ctx) => {
    const seen = new Set<string>();
    fields.forEach((field, index) => {
      if (seen.has(field.key)) {
        ctx.addIssue({ code: "custom", message: `Clé en double : ${field.key}`, path: [index, "key"] });
      }
      seen.add(field.key);
    });
  });

/** Champs lus en base : une définition abîmée est ignorée, jamais bloquante. */
export function parseBusinessFields(raw: unknown): BusinessField[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const fields: BusinessField[] = [];
  for (const item of raw) {
    const parsed = businessFieldSchema.safeParse(item);
    if (!parsed.success || seen.has(parsed.data.key)) continue;
    seen.add(parsed.data.key);
    fields.push(parsed.data);
  }
  return fields;
}

export type BusinessInfoValue = string | string[] | boolean;
export type BusinessInfo = Record<string, BusinessInfoValue>;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

/** Réponses déjà enregistrées (JSON en base), sans les valeurs d'un autre format. */
export function readBusinessInfo(raw: unknown): BusinessInfo {
  if (!isPlainObject(raw)) return {};
  const info: BusinessInfo = {};
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value === "string" || typeof value === "boolean") info[key] = value;
    else if (Array.isArray(value) && value.every((item) => typeof item === "string")) info[key] = value;
  }
  return info;
}

/**
 * Réponses du vendeur, contrôlées d'après les champs du type. Les clés
 * inconnues sont ignorées ; chaque erreur est rangée sous la clé du champ.
 * `isPhoto` dit si une adresse est bien un fichier envoyé sur Kwetu Shop.
 */
export function validateBusinessInfo(
  fields: BusinessField[],
  input: unknown,
  isPhoto: (url: string) => boolean,
): { info: BusinessInfo; errors: Record<string, string> } {
  const source = isPlainObject(input) ? input : {};
  const info: BusinessInfo = {};
  const errors: Record<string, string> = {};

  for (const field of fields) {
    const raw = source[field.key];
    switch (field.type) {
      case "text":
      case "textarea": {
        const value = typeof raw === "string" ? raw.trim() : "";
        const max = field.max ?? TEXT_MAX[field.type];
        if (value.length > max) errors[field.key] = `${max} caractères au plus`;
        else if (value) info[field.key] = value;
        else if (field.required) errors[field.key] = "Champ obligatoire";
        break;
      }
      case "choice": {
        const value = typeof raw === "string" ? raw.trim() : "";
        if (value && !field.options?.includes(value)) errors[field.key] = "Choix inconnu";
        else if (value) info[field.key] = value;
        else if (field.required) errors[field.key] = "Fais un choix";
        break;
      }
      case "multi": {
        const list = Array.isArray(raw) ? raw.filter((item): item is string => typeof item === "string") : [];
        const values = [...new Set(list.map((item) => item.trim()).filter(Boolean))];
        if (values.some((value) => !field.options?.includes(value))) errors[field.key] = "Choix inconnu";
        else if (values.length) info[field.key] = values;
        else if (field.required) errors[field.key] = "Choisis au moins une réponse";
        break;
      }
      case "toggle": {
        if (raw === true || raw === false) info[field.key] = raw;
        if (field.required && raw !== true) errors[field.key] = "À confirmer";
        break;
      }
      case "photo": {
        const value = typeof raw === "string" ? raw.trim() : "";
        if (value && !isPhoto(value)) errors[field.key] = "Photo invalide : envoie-la depuis Kwetu Shop";
        else if (value) info[field.key] = value;
        else if (field.required) errors[field.key] = "Ajoute la photo";
        break;
      }
    }
  }
  return { info, errors };
}

/** Message d'erreur unique, avec le nom du premier champ en défaut. */
export function businessInfoErrorMessage(fields: BusinessField[], errors: Record<string, string>) {
  const field = fields.find((item) => errors[item.key]);
  return field ? `${field.label} : ${errors[field.key]}` : "Informations du Business invalides";
}

/** Ce que tout le monde peut voir : ni pièces justificatives ni champs privés. */
export function publicBusinessInfo(fields: BusinessField[], info: BusinessInfo): BusinessInfo {
  const shown: BusinessInfo = {};
  for (const field of fields) {
    if (field.private || field.type === "photo") continue;
    const value = info[field.key];
    if (value !== undefined) shown[field.key] = value;
  }
  return shown;
}

const CATEGORY_IDS: readonly string[] = CATEGORIES.map((category) => category.id);
export const MAIN_CATEGORIES_MAX = 8;

/** Catégories principales : identifiants connus, sans doublon. Null si un identifiant est inconnu. */
export function cleanMainCategories(input: readonly string[] | undefined | null): string[] | null {
  const values = [...new Set((input ?? []).map((item) => item.trim()).filter(Boolean))];
  if (values.some((value) => !CATEGORY_IDS.includes(value))) return null;
  return values.slice(0, MAIN_CATEGORIES_MAX);
}

export type BusinessVerification = "NOT_REQUIRED" | "PENDING" | "APPROVED" | "REJECTED";
export type BusinessStatus = "ACTIVE" | "PENDING_VERIFICATION" | "REJECTED" | "SUSPENDED";

/**
 * Statut lisible d'un Business, tiré des champs existants : la publication
 * reste `isActive` (et `suspendedAt`), la vérification s'y ajoute.
 */
export function businessStatus(shop: {
  isActive: boolean;
  suspendedAt?: Date | string | null;
  verification?: BusinessVerification | string | null;
}): BusinessStatus {
  if (shop.verification === "PENDING") return "PENDING_VERIFICATION";
  if (shop.verification === "REJECTED") return "REJECTED";
  if (!shop.isActive || shop.suspendedAt) return "SUSPENDED";
  return "ACTIVE";
}

/** Minuscules sans accents : « Pâtisserie » se trouve en tapant « patis ». */
export function searchText(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

/** Recherche d'un type : chaque mot tapé doit se trouver dans son nom, sa description ou ses mots-clés. */
export function matchesBusinessType(
  type: { label: string; description?: string | null; keywords?: readonly string[] },
  query: string,
) {
  const words = searchText(query).split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const haystack = searchText([type.label, type.description ?? "", ...(type.keywords ?? [])].join(" "));
  return words.every((word) => haystack.includes(word));
}

/** Identifiant d'un type créé dans l'admin, tiré de son nom. */
export function businessTypeId(label: string) {
  return searchText(label)
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
}
