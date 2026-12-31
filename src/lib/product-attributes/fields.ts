/**
 * Attributs d'article selon la catégorie : marque, RAM, matière, contenance…
 *
 * Les définitions sont dans la table category_attribute_schema, gérée par
 * l'équipe. Chaque modification crée une nouvelle version : un article garde
 * la version avec laquelle il a été rempli, donc une modification ne casse
 * jamais un ancien article.
 *
 * Fichier pur (sans base de données), partagé par l'API et les tests.
 */
import { z } from "zod";

export const ATTRIBUTE_TYPES = [
  "text",
  "textarea",
  "number",
  "measure",
  "choice",
  "multi",
  "toggle",
  "date",
] as const;
export type AttributeType = (typeof ATTRIBUTE_TYPES)[number];

/** Une taille ou une dimension enregistrée (même limite que l'API articles). */
export const SIZE_MAX_LENGTH = 20;
export const ATTRIBUTE_FIELDS_MAX = 30;
const TEXT_MAX = 120;
const TEXTAREA_MAX = 1000;
const CHOICE_MAX = 60;
const MULTI_MAX = 12;

const label = z.string().trim().min(1).max(60);
const option = z.string().trim().min(1).max(CHOICE_MAX);
const unit = z.string().trim().min(1).max(12);

const fieldShape = z.object({
  key: z
    .string()
    .regex(/^[a-z][a-zA-Z0-9]{0,39}$/, "Clé : lettres et chiffres, commence par une minuscule"),
  label,
  type: z.enum(ATTRIBUTE_TYPES),
  required: z.boolean().optional(),
  hint: z.string().trim().max(160).optional(),
  placeholder: z.string().trim().max(80).optional(),
  /** choice et multi : valeurs proposées. */
  options: z.array(option).max(60).optional(),
  /** choice et multi : le vendeur peut écrire sa propre valeur. */
  custom: z.boolean().optional(),
  /** number : unité affichée après la valeur (« Go », « km »). */
  unit: unit.optional(),
  /** measure : unités au choix, la première est proposée (« g », « kg »). */
  units: z.array(unit).min(1).max(8).optional(),
  /** number et measure : bornes de la valeur. */
  min: z.number().finite().optional(),
  max: z.number().finite().optional(),
  /** text et textarea : longueur maximale. */
  maxLength: z.number().int().min(1).max(TEXTAREA_MAX).optional(),
  /** multi : nombre de choix maximal. */
  maxItems: z.number().int().min(1).max(30).optional(),
  /** Valeur remplie d'avance sur un nouvel article. */
  default: z
    .union([
      z.string(),
      z.number(),
      z.boolean(),
      z.array(z.string()),
      z.object({ amount: z.number(), unit: z.string() }),
    ])
    .optional(),
});

export type AttributeField = z.infer<typeof fieldShape>;

export const attributeFieldSchema = fieldShape.superRefine((field, ctx) => {
  const issue = (message: string) => ctx.addIssue({ code: "custom", message: `${field.label} : ${message}` });
  if ((field.type === "choice" || field.type === "multi") && !field.options?.length && !field.custom) {
    issue("donne des options ou autorise une valeur libre");
  }
  if (field.type === "measure" && !field.units?.length) issue("donne au moins une unité");
  if (field.min !== undefined && field.max !== undefined && field.min > field.max) {
    issue("le minimum dépasse le maximum");
  }
  if (field.type === "toggle" && field.required) issue("une case à cocher ne peut pas être obligatoire");
  if (field.default !== undefined) {
    const { error } = cleanAttributeValue(field, field.default);
    if (error) issue(`valeur par défaut refusée (${error})`);
  }
});

export const attributeFieldsSchema = z
  .array(attributeFieldSchema)
  .max(ATTRIBUTE_FIELDS_MAX)
  .superRefine((fields, ctx) => {
    const seen = new Set<string>();
    for (const field of fields) {
      if (seen.has(field.key)) {
        ctx.addIssue({ code: "custom", message: `Clé en double : ${field.key}` });
      }
      seen.add(field.key);
    }
  });

/** Tailles d'une catégorie : « Pointures » pour les chaussures, « Dimensions » pour un lit. */
export const sizeConfigSchema = z.object({
  /** Titre côté vendeur, au pluriel. */
  label: z.string().trim().min(1).max(30),
  /** Titre côté acheteur, au singulier (« Pointure · 42 »). */
  one: z.string().trim().min(1).max(30),
  presets: z.array(z.string().trim().min(1).max(SIZE_MAX_LENGTH)).max(40),
  /** Le vendeur peut ajouter sa propre taille. */
  custom: z.boolean(),
  /** Aide à la saisie « largeur × longueur (× hauteur) ». */
  dimension: z.boolean().optional(),
});
export type SizeConfig = z.infer<typeof sizeConfigSchema>;

export const categorySchemaInput = z.object({
  fields: attributeFieldsSchema,
  sizes: sizeConfigSchema.nullable(),
  colors: z.boolean(),
});
export type CategorySchemaInput = z.infer<typeof categorySchemaInput>;

export type AttributeValue =
  | string
  | number
  | boolean
  | string[]
  | { amount: number; unit: string };
export type AttributeValues = Record<string, AttributeValue>;

/** Ce qui est en base, lu sans jamais planter : un schéma abîmé devient vide. */
export function readCategorySchema(row: { fields: unknown; sizes: unknown; colors: boolean }) {
  const fields = attributeFieldsSchema.safeParse(row.fields);
  const sizes = row.sizes == null ? null : sizeConfigSchema.safeParse(row.sizes);
  return {
    fields: fields.success ? fields.data : [],
    sizes: sizes?.success ? sizes.data : null,
    colors: row.colors,
  };
}

export function readAttributeValues(value: unknown): AttributeValues {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as AttributeValues) : {};
}

const fold = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

function parseNumber(raw: unknown): number | null | undefined {
  if (raw === undefined || raw === null) return null;
  if (typeof raw === "number") return Number.isFinite(raw) ? raw : undefined;
  if (typeof raw !== "string") return undefined;
  const text = raw.trim().replace(/\s/g, "").replace(",", ".");
  if (!text) return null;
  const n = /^-?\d+(\.\d+)?$/.test(text) ? Number(text) : Number.NaN;
  return Number.isFinite(n) ? n : undefined;
}

function inRange(field: AttributeField, n: number) {
  if (field.min !== undefined && n < field.min) return `au moins ${numberText(field.min)}`;
  if (field.max !== undefined && n > field.max) return `au plus ${numberText(field.max)}`;
  return null;
}

/** Valeur proposée ou libre, à l'orthographe de l'option quand elle existe. */
function pickOption(field: AttributeField, raw: string): { value?: string; error?: string } {
  const text = raw.trim().replace(/\s+/g, " ");
  if (!text) return {};
  const known = field.options?.find((item) => fold(item) === fold(text));
  if (known) return { value: known };
  if (!field.custom) return { error: `choix inconnu « ${text.slice(0, 30)} »` };
  if (text.length > CHOICE_MAX) return { error: `${CHOICE_MAX} caractères au plus` };
  return { value: text };
}

function isDate(text: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (!match) return false;
  const [year, month, day] = match.slice(1).map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    year >= 1900 &&
    year <= 2200 &&
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

/**
 * Une valeur nettoyée, rien (vide) ou une erreur courte.
 * Une case non cochée compte comme vide : seul « oui » s'affiche.
 */
export function cleanAttributeValue(
  field: AttributeField,
  raw: unknown,
): { value?: AttributeValue; error?: string } {
  if (raw === undefined || raw === null) return {};
  switch (field.type) {
    case "text":
    case "textarea": {
      if (typeof raw !== "string") return { error: "texte attendu" };
      const value =
        field.type === "text"
          ? raw.trim().replace(/\s+/g, " ")
          : raw.trim().replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n");
      if (!value) return {};
      const max = field.maxLength ?? (field.type === "text" ? TEXT_MAX : TEXTAREA_MAX);
      return value.length > max ? { error: `${max} caractères au plus` } : { value };
    }
    case "number": {
      const n = parseNumber(raw);
      if (n === null) return {};
      if (n === undefined) return { error: "nombre attendu" };
      const range = inRange(field, n);
      return range ? { error: range } : { value: Math.round(n * 1000) / 1000 };
    }
    case "measure": {
      if (typeof raw !== "object" || Array.isArray(raw)) return { error: "valeur et unité attendues" };
      const { amount, unit: rawUnit } = raw as { amount?: unknown; unit?: unknown };
      const n = parseNumber(amount);
      if (n === null) return {};
      if (n === undefined) return { error: "nombre attendu" };
      if (n <= 0) return { error: "doit être supérieur à 0" };
      const range = inRange(field, n);
      if (range) return { error: range };
      const units = field.units ?? [];
      const picked = units.find((item) => typeof rawUnit === "string" && fold(item) === fold(rawUnit));
      if (!picked) return { error: `unité attendue : ${units.join(", ")}` };
      return { value: { amount: Math.round(n * 1000) / 1000, unit: picked } };
    }
    case "choice":
      return typeof raw === "string" ? pickOption(field, raw) : { error: "choix attendu" };
    case "multi": {
      if (!Array.isArray(raw)) return { error: "liste attendue" };
      const picked: string[] = [];
      for (const item of raw) {
        if (typeof item !== "string") return { error: "liste attendue" };
        const { value, error } = pickOption(field, item);
        if (error) return { error };
        if (value && !picked.some((done) => fold(done) === fold(value))) picked.push(value);
      }
      if (!picked.length) return {};
      const max = field.maxItems ?? MULTI_MAX;
      return picked.length > max ? { error: `${max} choix au plus` } : { value: picked };
    }
    case "toggle":
      if (typeof raw !== "boolean") return { error: "oui ou non attendu" };
      return raw ? { value: true } : {};
    case "date":
      if (typeof raw !== "string") return { error: "date attendue" };
      if (!raw.trim()) return {};
      return isDate(raw.trim()) ? { value: raw.trim() } : { error: "date invalide (AAAA-MM-JJ)" };
  }
}

/**
 * Valeurs envoyées par le vendeur, contrôlées champ par champ.
 * Les clés inconnues sont ignorées ; un champ obligatoire vide est une erreur.
 */
export function validateAttributes(fields: AttributeField[], input: unknown) {
  const values: AttributeValues = {};
  const errors: Record<string, string> = {};
  if (input !== undefined && input !== null && (typeof input !== "object" || Array.isArray(input))) {
    return { values, errors: { _: "Caractéristiques illisibles" } };
  }
  const raw = (input ?? {}) as Record<string, unknown>;
  for (const field of fields) {
    const { value, error } = cleanAttributeValue(field, raw[field.key]);
    if (error) errors[field.key] = `${field.label} : ${error}`;
    else if (value !== undefined) values[field.key] = value;
    else if (field.required) errors[field.key] = `Indique : ${field.label}`;
  }
  return { values, errors };
}

export function attributesErrorMessage(errors: Record<string, string>) {
  const list = Object.values(errors);
  if (!list.length) return null;
  return list.length > 1 ? `${list[0]} (et ${list.length - 1} autre${list.length > 2 ? "s" : ""})` : list[0];
}

export function numberText(n: number) {
  return String(n).replace(".", ",");
}

/** Texte d'une valeur sur la fiche (« 8 Go », « Coton, Lin », « 31/12/2026 »). */
export function attributeText(field: AttributeField, value: AttributeValue): string | null {
  switch (field.type) {
    case "number":
      return typeof value === "number" ? `${numberText(value)}${field.unit ? ` ${field.unit}` : ""}` : null;
    case "measure":
      return value && typeof value === "object" && !Array.isArray(value)
        ? `${numberText(value.amount)} ${value.unit}`
        : null;
    case "multi":
      return Array.isArray(value) ? value.join(", ") : null;
    case "toggle":
      return value === true ? "Oui" : null;
    case "date":
      return typeof value === "string" && isDate(value) ? value.split("-").reverse().join("/") : null;
    default:
      return typeof value === "string" ? value : null;
  }
}

export type AttributeLine = { key: string; label: string; text: string };

/** Caractéristiques à montrer, dans l'ordre des champs. */
export function attributeLines(fields: AttributeField[], values: AttributeValues): AttributeLine[] {
  const lines: AttributeLine[] = [];
  for (const field of fields) {
    const value = values[field.key];
    if (value === undefined) continue;
    const text = attributeText(field, value);
    if (text) lines.push({ key: field.key, label: field.label, text });
  }
  return lines;
}
