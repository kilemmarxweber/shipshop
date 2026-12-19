import { z } from "zod";

/** Localisation d'une boutique : ville du référentiel + adresse libre. */
export const shopLocationBodySchema = z.object({
  cityId: z.string().min(1).max(80).nullable().optional(),
  commune: z.string().trim().max(120).nullable().optional(),
  quartier: z.string().trim().max(120).nullable().optional(),
  address: z.string().trim().max(200).nullable().optional(),
});

export const SHOP_LOCATION_SELECT = {
  cityId: true,
  commune: true,
  quartier: true,
  address: true,
  city: { select: { id: true, name: true, countryIso: true, country: { select: { name: true } } } },
} as const;
