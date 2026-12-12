import { z } from "zod";

import { normalizeAccountPhone } from "@/lib/phone";

/** Champs contact acceptés à la création / modification d'une boutique. */
export const shopContactBodySchema = z.object({
  contactPhone: z.string().max(32).optional().nullable(),
  contactEmail: z.string().max(160).optional().nullable(),
});

export type ShopContactBody = z.infer<typeof shopContactBodySchema>;

/**
 * Téléphone au format « + indicatif + numéro », null si vide. Lève une erreur
 * si invalide. `countryIso` : pays du vendeur, si l'indicatif n'est pas saisi.
 */
export function normalizeShopPhone(
  raw: string | null | undefined,
  countryIso?: string | null,
) {
  const value = raw?.trim() ?? "";
  if (!value) return null;
  const phone = normalizeAccountPhone(value, countryIso);
  if (!phone) throw new Error("Numéro de téléphone de la boutique invalide");
  return phone;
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
export function shopContactData(
  body: ShopContactBody,
  countryIso?: string | null,
) {
  return {
    ...(body.contactPhone !== undefined
      ? { contactPhone: normalizeShopPhone(body.contactPhone, countryIso) }
      : {}),
    ...(body.contactEmail !== undefined
      ? { contactEmail: normalizeShopEmail(body.contactEmail) }
      : {}),
  };
}
