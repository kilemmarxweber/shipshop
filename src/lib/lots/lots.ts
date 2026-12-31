/**
 * Lots et péremption (phase 6) : règles pures, partagées par l'API et les tests.
 *
 * Un lot se vend jusqu'à sa date de péremption incluse (jour de Kinshasa).
 * Chaque vente prend d'abord le lot qui expire le plus tôt (FEFO) ; un lot
 * sans date passe après ceux qui en ont une.
 */
import { z } from "zod";

export const LOT_NUMBER_MAX = 40;
export const LOT_NOTE_MAX = 200;
export const LOT_QUANTITY_MAX = 1_000_000;
/** Alerte au vendeur quand un lot entre dans ces derniers jours. */
export const NEAR_EXPIRY_DAYS = 30;
/** Fuseau des dates de péremption (jour civil). */
const ZONE_OFFSET_MS = 60 * 60 * 1000; // Kinshasa : UTC+1, sans heure d'été.

export class LotInputError extends Error {
  constructor(
    message: string,
    readonly code = "LOT_INVALID",
    readonly status = 400,
  ) {
    super(message);
    this.name = "LotInputError";
  }
}

/** Jour civil à Kinshasa, « AAAA-MM-JJ ». */
export function todayKey(now: Date = new Date()) {
  return new Date(now.getTime() + ZONE_OFFSET_MS).toISOString().slice(0, 10);
}

/** Date d'une colonne `@db.Date` (minuit UTC) → « AAAA-MM-JJ ». */
export function dayKey(date: Date | string | null | undefined) {
  if (!date) return null;
  if (typeof date === "string") return /^\d{4}-\d{2}-\d{2}/.test(date) ? date.slice(0, 10) : null;
  return Number.isFinite(date.getTime()) ? date.toISOString().slice(0, 10) : null;
}

/** « AAAA-MM-JJ » → Date à minuit UTC (valeur d'une colonne `@db.Date`). */
export function dateOfKey(key: string) {
  return new Date(`${key}T00:00:00.000Z`);
}

/** Périmé : la date est passée (le jour même, le lot se vend encore). */
export function isExpired(expiresOn: Date | string | null | undefined, today = todayKey()) {
  const key = dayKey(expiresOn);
  return key !== null && key < today;
}

/** Jours restants avant la fin (0 : dernier jour) ; null : sans date. */
export function daysLeft(expiresOn: Date | string | null | undefined, today = todayKey()) {
  const key = dayKey(expiresOn);
  if (key === null) return null;
  return Math.round((dateOfKey(key).getTime() - dateOfKey(today).getTime()) / 86_400_000);
}

export type LotState = "ok" | "soon" | "expired" | "empty";

/** Pour l'affichage : vide, périmé, bientôt périmé ou valable. */
export function lotState(
  lot: { quantity: number; expiresOn: Date | string | null },
  today = todayKey(),
): LotState {
  if (isExpired(lot.expiresOn, today)) return "expired";
  if (lot.quantity <= 0) return "empty";
  const left = daysLeft(lot.expiresOn, today);
  return left !== null && left <= NEAR_EXPIRY_DAYS ? "soon" : "ok";
}

type FefoLot = { id: string; quantity: number; expiresOn: Date | string | null; createdAt: Date | string };

/** Ordre de vente : date la plus proche d'abord, sans date à la fin, puis le plus ancien. */
export function fefoOrder<T extends FefoLot>(lots: readonly T[]) {
  const time = (value: Date | string) => new Date(value).getTime();
  return [...lots].sort((a, b) => {
    const ka = dayKey(a.expiresOn);
    const kb = dayKey(b.expiresOn);
    if (ka !== kb) {
      if (ka === null) return 1;
      if (kb === null) return -1;
      return ka < kb ? -1 : 1;
    }
    return time(a.createdAt) - time(b.createdAt);
  });
}

/**
 * Unités à prendre dans chaque lot pour `quantity` unités : lots valables et
 * non vides, dans l'ordre FEFO. `missing` > 0 : le reste vient du stock sans lot.
 */
export function planLotPicks<T extends FefoLot>(lots: readonly T[], quantity: number, today = todayKey()) {
  let left = Math.max(0, Math.floor(quantity));
  const picks: { lot: T; quantity: number }[] = [];
  for (const lot of fefoOrder(lots.filter((row) => row.quantity > 0 && !isExpired(row.expiresOn, today)))) {
    if (left <= 0) break;
    const take = Math.min(lot.quantity, left);
    picks.push({ lot, quantity: take });
    left -= take;
  }
  return { picks, missing: left };
}

const dateKeySchema = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Date au format AAAA-MM-JJ")
  .refine((value) => {
    const date = dateOfKey(value);
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
  }, "Date impossible");

export const lotInputSchema = z.object({
  lotNumber: z.string().trim().min(1).max(LOT_NUMBER_MAX),
  /** Dernier jour de vente ; null ou absent : sans péremption. */
  expiresOn: dateKeySchema.nullable().optional(),
  quantity: z.number().int().min(0).max(LOT_QUANTITY_MAX),
  optionColor: z.string().max(40).nullable().optional(),
  optionSize: z.string().max(20).nullable().optional(),
  /**
   * RECEIPT : nouvelle arrivée, le stock augmente. UNTRACKED : range des
   * unités déjà en stock (sans lot) dans ce lot, le stock ne change pas.
   */
  source: z.enum(["RECEIPT", "UNTRACKED"]).default("RECEIPT"),
  note: z.string().trim().max(LOT_NOTE_MAX).optional(),
});
export type LotInput = z.infer<typeof lotInputSchema>;

export const lotUpdateSchema = z.object({
  /** Nouvelle quantité restante (inventaire, casse, rappel). */
  quantity: z.number().int().min(0).max(LOT_QUANTITY_MAX).optional(),
  /** Corrections tant qu'aucune unité du lot n'est vendue. */
  lotNumber: z.string().trim().min(1).max(LOT_NUMBER_MAX).optional(),
  expiresOn: dateKeySchema.nullable().optional(),
  note: z.string().trim().max(LOT_NOTE_MAX).optional(),
});
export type LotUpdate = z.infer<typeof lotUpdateSchema>;

/** Message clair à partir d'une erreur zod sur un lot. */
export function lotSchemaMessage(error: z.ZodError) {
  const issue = error.issues[0];
  const field = String(issue?.path[0] ?? "");
  if (field === "lotNumber") return `Numéro de lot : 1 à ${LOT_NUMBER_MAX} caractères`;
  if (field === "expiresOn") return issue?.message === "Date impossible" ? "Date de péremption impossible" : "Date de péremption au format AAAA-MM-JJ";
  if (field === "quantity") return "Quantité : un nombre entier positif";
  return "Vérifie les informations du lot";
}

/** « 03/2027 » : mois et année, comme sur les emballages. */
export function expiryLabel(expiresOn: Date | string | null | undefined) {
  const key = dayKey(expiresOn);
  return key ? `${key.slice(5, 7)}/${key.slice(0, 4)}` : null;
}

/** « 31/03/2027 » : la date complète, pour les messages. */
export function dateLabel(expiresOn: Date | string | null | undefined) {
  const key = dayKey(expiresOn);
  return key ? `${key.slice(8, 10)}/${key.slice(5, 7)}/${key.slice(0, 4)}` : null;
}
