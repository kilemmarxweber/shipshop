import { z } from "zod";

import { composePhone, isValidContactPhone, splitPhone } from "@/lib/phone";

/** Champs contact acceptés à la création / modification d'une boutique. */
export const shopContactBodySchema = z.object({
  contactPhone: z.string().max(32).optional().nullable(),
  contactEmail: z.string().max(160).optional().nullable(),
});

export type ShopContactBody = z.infer<typeof shopContactBodySchema>;

/** Téléphone au format +243…, null si vide. Lève une erreur si invalide. */
export function normalizeShopPhone(raw: string | null | undefined) {
  const value = raw?.trim() ?? "";
  if (!value) return null;
  if (!isValidContactPhone(value)) {
    throw new Error("Numéro de téléphone de la boutique invalide");
  }
  const { dial, national } = splitPhone(value);
  return composePhone(dial, national) || null;
}

/** E-mail en minuscules, null si vide. Lève une erreur si invalide. */
export function normalizeShopEmail(raw: string | null | undefined) {
  const value = raw?.trim().toLowerCase() ?? "";
  if (!value) return null;
  if (!z.string().email().safeParse(value).success) {
    throw new Error("E-mail de la boutique invalide");
  }
  return value;
}

/** Données Prisma pour les champs contact présents dans le corps. */
export function shopContactData(body: ShopContactBody) {
  return {
    ...(body.contactPhone !== undefined
      ? { contactPhone: normalizeShopPhone(body.contactPhone) }
      : {}),
    ...(body.contactEmail !== undefined
      ? { contactEmail: normalizeShopEmail(body.contactEmail) }
      : {}),
  };
}
