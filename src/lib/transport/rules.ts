/** Règles du transport entre villes : type de livraison, moyens, coût. Fonctions pures. */

export const TRANSPORT_MODES = ["BUS", "VEHICLE", "MOTO", "PLANE"] as const;
export type TransportMode = (typeof TRANSPORT_MODES)[number];
export type DeliveryKind = "LOCAL" | "REGIONAL" | "INTERCITY" | "INTERNATIONAL";

export const MODE_LABEL: Record<TransportMode, string> = { BUS: "Bus", VEHICLE: "Véhicule", MOTO: "Moto", PLANE: "Avion" };
export const KIND_LABEL: Record<DeliveryKind, string> = {
  LOCAL: "Locale",
  REGIONAL: "Régionale",
  INTERCITY: "Interurbaine",
  INTERNATIONAL: "Internationale",
};

type CityRef = { id: string; countryIso: string };

/**
 * Deux pays différents : toujours international, même à 10 km (Kinshasa –
 * Brazzaville). Deux villes d'un même pays : interurbain, sauf si l'équipe a
 * déclaré la route régionale.
 */
export function classifyDelivery(from: CityRef, to: CityRef, routeKind?: DeliveryKind | null): DeliveryKind {
  if (from.countryIso !== to.countryIso) return "INTERNATIONAL";
  if (from.id === to.id) return "LOCAL";
  return routeKind === "REGIONAL" ? "REGIONAL" : "INTERCITY";
}

export type Parcel = {
  weightGrams: number;
  lengthCm?: number | null;
  widthCm?: number | null;
  heightCm?: number | null;
};

export const totalGrams = (parcels: readonly Parcel[]) => parcels.reduce((sum, parcel) => sum + parcel.weightGrams, 0);

/**
 * Poids facturé pour tout l'envoi : le plus élevé du poids réel et du poids
 * volumétrique, si le transporteur en tient compte.
 */
export function billableGrams(parcels: readonly Parcel[], divisor?: number | null) {
  const real = totalGrams(parcels);
  if (!divisor) return real;
  const cm3 = parcels.reduce((sum, p) => sum + (p.lengthCm ?? 0) * (p.widthCm ?? 0) * (p.heightCm ?? 0), 0);
  return Math.max(real, Math.round((cm3 * 1000) / divisor));
}

export type RateTerms = {
  mode: TransportMode;
  /** Null : sur devis. */
  pricePerKgCents: number | null;
  minCents: number;
  volumetricDivisor: number | null;
  /** AAAA-MM-JJ, jours inclus. Null : sans limite. */
  validFrom: string | null;
  validTo: string | null;
  isActive: boolean;
};

export type CargoCost = { billableGrams: number; amountCents: number };

/** Coût cargo = poids facturé × prix au kilo, avec un minimum. Null : il faut un devis. */
export function cargoCost(parcels: readonly Parcel[], rate: Pick<RateTerms, "pricePerKgCents" | "minCents" | "volumetricDivisor">): CargoCost | null {
  if (rate.pricePerKgCents == null) return null;
  const grams = billableGrams(parcels, rate.volumetricDivisor);
  return { billableGrams: grams, amountCents: Math.max(rate.minCents, Math.round((grams * rate.pricePerKgCents) / 1000)) };
}

export const isRateValid = (rate: Pick<RateTerms, "isActive" | "validFrom" | "validTo">, day: string) =>
  rate.isActive && (!rate.validFrom || rate.validFrom <= day) && (!rate.validTo || day <= rate.validTo);

type Period = { validFrom: string | null; validTo: string | null };

/** Deux tarifs du même moyen et du même transporteur ne doivent jamais se chevaucher. */
export const periodsOverlap = (a: Period, b: Period) =>
  (a.validFrom ?? "") <= (b.validTo ?? "9999") && (b.validFrom ?? "") <= (a.validTo ?? "9999");

/** Moyen proposé en premier : véhicule en région, avion pour les longues distances. */
const PREFERRED: Record<DeliveryKind, readonly TransportMode[]> = {
  LOCAL: ["VEHICLE", "MOTO", "BUS", "PLANE"],
  REGIONAL: ["VEHICLE", "MOTO", "BUS", "PLANE"],
  INTERCITY: ["PLANE", "BUS", "VEHICLE", "MOTO"],
  INTERNATIONAL: ["PLANE", "BUS", "VEHICLE", "MOTO"],
};

/** Tarifs valables ce jour-là, avec leur coût, le moyen conseillé en premier. Sans poids : coût inconnu. */
export function transportOptions<R extends RateTerms>(kind: DeliveryKind, rates: R[], day: string, parcels: readonly Parcel[] | null) {
  const rank = (mode: TransportMode) => PREFERRED[kind].indexOf(mode);
  return rates
    .filter((rate) => isRateValid(rate, day))
    .map((rate) => ({ rate, cost: parcels ? cargoCost(parcels, rate) : null }))
    .sort(
      (a, b) =>
        rank(a.rate.mode) - rank(b.rate.mode) ||
        // Sur devis : après les tarifs connus.
        Number(a.rate.pricePerKgCents == null) - Number(b.rate.pricePerKgCents == null) ||
        (a.cost?.amountCents ?? a.rate.pricePerKgCents ?? 0) - (b.cost?.amountCents ?? b.rate.pricePerKgCents ?? 0),
    );
}

/** « 1 à 3 jours », ou null si le délai n'est pas renseigné. */
export function delayText(minDays: number | null, maxDays: number | null) {
  const [low, high] = [minDays ?? maxDays, maxDays ?? minDays];
  if (low == null || high == null) return null;
  if (high === 0) return "le jour même";
  return low === high ? `${high} jour${high > 1 ? "s" : ""}` : `${low} à ${high} jours`;
}
