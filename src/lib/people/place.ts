/**
 * Adresse d'un livreur ou d'un partenaire de livraison : détaillée (ville,
 * commune, quartier, avenue, parcelle), ou en texte libre depuis une ancienne
 * version. `address` est toujours remplie, c'est elle qu'on affiche ; le détail
 * sert à la modifier. Fonctions pures, sans base.
 */
import { z } from "zod";
import { composeAddress } from "@/lib/address";
import { CITY_MAX_REACH_KM, kmBetween, type GeoPoint } from "@/lib/geo/match";
import { PeopleError } from "@/lib/people/errors";

const part = (max: number) =>
  z
    .string()
    .trim()
    .max(max, "Adresse trop longue")
    .nullable()
    .transform((text) => text || null)
    .optional();

/** Champs d'adresse d'une requête ; absents : inchangés. */
export const placeShape = {
  cityId: part(60),
  commune: part(80),
  quartier: part(80),
  avenue: part(120),
  parcelle: part(60),
  /** Position relevée par GPS ou placée sur la carte ; null : aucune. */
  lat: z.number().min(-90).max(90).nullable().optional(),
  lng: z.number().min(-180).max(180).nullable().optional(),
};

export type PlaceInput = {
  address?: string | null;
  cityId?: string | null;
  commune?: string | null;
  quartier?: string | null;
  avenue?: string | null;
  parcelle?: string | null;
  lat?: number | null;
  lng?: number | null;
};

type Detail = Record<"cityId" | "commune" | "quartier" | "avenue" | "parcelle", string | null>;
const NO_DETAIL: Detail = { cityId: null, commune: null, quartier: null, avenue: null, parcelle: null };
const DETAIL = Object.keys(NO_DETAIL) as (keyof Detail)[];

/**
 * Colonnes d'adresse à écrire (vide : rien ne change).
 * `city` : la ville de `input.cityId`, null si elle n'existe pas ou n'est plus proposée.
 */
export function placeData(
  input: PlaceInput,
  city: (GeoPoint & { name: string }) | null,
  before?: { address: string | null },
): Partial<Detail & { address: string | null }> {
  const { address } = input;
  if (DETAIL.every((key) => input[key] === undefined)) {
    // Texte libre : s'il change, l'ancien détail ne le décrit plus.
    return address === undefined || address === before?.address ? {} : { ...NO_DETAIL, address };
  }
  const detail: Detail = { ...NO_DETAIL };
  for (const key of DETAIL) detail[key] = input[key] ?? null;
  if (DETAIL.every((key) => detail[key] === null)) return { ...NO_DETAIL, address: address ?? null };
  if (!detail.cityId) throw new PeopleError("Choisissez la ville", 400, "CITY_REQUIRED");
  if (!city) throw new PeopleError("Ville inconnue ou désactivée", 400, "BAD_CITY");
  if (!detail.commune && (detail.quartier || detail.avenue || detail.parcelle)) {
    throw new PeopleError("Indiquez la commune", 400, "COMMUNE_REQUIRED");
  }
  return { ...detail, address: composeAddress({ city: city.name, ...detail }) };
}

/** Position donnée, vérifiée ; `undefined` : inchangée, null : aucune. */
export function placePosition(input: PlaceInput, city: (GeoPoint & { name: string }) | null) {
  const { lat, lng } = input;
  if (lat === undefined && lng === undefined) return undefined;
  if (lat == null && lng == null) return null;
  if (lat == null || lng == null) {
    throw new PeopleError("Position incomplète : latitude et longitude", 400, "BAD_POSITION");
  }
  if (city && kmBetween(city, { lat, lng }) > CITY_MAX_REACH_KM) {
    throw new PeopleError(`Cette position n'est pas à ${city.name}`, 400, "BAD_POSITION");
  }
  return { lat, lng };
}

/** Kinshasa centre : position d'un livreur sans zone ni ville. */
const NOWHERE: GeoPoint = { lat: -4.305, lng: 15.311 };

type Around = {
  zone?: { centerLat: number; centerLng: number } | null;
  city?: GeoPoint | null;
};

/** Position de base d'un livreur dont l'adresse n'a pas été relevée. */
export function defaultPosition({ zone, city }: Around): GeoPoint {
  if (zone) return { lat: zone.centerLat, lng: zone.centerLng };
  return city ? { lat: city.lat, lng: city.lng } : NOWHERE;
}

/** Position relevée d'un livreur, ou null si c'est le centre d'une zone ou d'une ville. */
export function surveyedPosition(at: GeoPoint, { zone, city }: Around): GeoPoint | null {
  const centers = [NOWHERE, city, zone && { lat: zone.centerLat, lng: zone.centerLng }];
  return centers.some((center) => center && center.lat === at.lat && center.lng === at.lng)
    ? null
    : { lat: at.lat, lng: at.lng };
}
