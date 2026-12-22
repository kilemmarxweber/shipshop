/**
 * Choix du transport à la commande, quand une boutique est dans une autre
 * ville. Le prix reste une estimation : la boutique pèse le colis, puis le
 * client accepte le prix exact. Fonctions pures, aussi utilisées par l'app
 * mobile (src/shipments.ts).
 */
import { formatMoney } from "@/lib/money";
import type { WeightEstimate } from "@/lib/product-measures";
import { TRANSPORT_MODES, type DeliveryKind, type TransportMode } from "@/lib/transport/rules";

export type TripOption = {
  rateId: string;
  mode: TransportMode;
  provider: string | null;
  pricePerKgCents: number | null;
  minCents: number;
  currency: string;
  volumetricDivisor: number | null;
  minDays: number | null;
  maxDays: number | null;
  /** Vers un autre pays : douane prévue par l'équipe. Null : confirmée par la boutique. */
  customsCents: number | null;
  billableGrams: number | null;
  amountCents: number | null;
};

/** Réponse `transport` de /api/shipping/quote. Options : la plus adaptée d'abord. */
export type Trip = {
  kind?: DeliveryKind;
  from: { name: string; country?: string };
  to: { name: string; country?: string };
  options: TripOption[];
  estimatedWeight: WeightEstimate | null;
  /** Un partenaire reçoit le colis dans la ville d'arrivée. */
  partner?: boolean;
  /** Il peut livrer à domicile, en option, une fois le colis arrivé. */
  finalDelivery?: boolean;
};

/** Ce qui se passe à l'arrivée du colis, dit avant la commande. */
export function arrivalText(trips: readonly Trip[], city: string) {
  if (trips.every((trip) => trip.finalDelivery)) {
    return `À l’arrivée à ${city}, tu récupères le colis chez notre partenaire, ou tu paies une livraison à domicile si tu préfères.`;
  }
  if (trips.every((trip) => trip.partner)) return `À l’arrivée, tu récupères le colis chez notre partenaire à ${city}.`;
  return `À l’arrivée, tu récupères le colis à ${city}, auprès du transporteur.`;
}

export const isAbroad = (trips: readonly Trip[]) => trips.some((trip) => trip.kind === "INTERNATIONAL");

/** La ville, et son pays quand l'envoi passe une frontière. */
export const tripPlace = (trip: Trip, end: "from" | "to") =>
  trip.kind === "INTERNATIONAL" && trip[end].country ? `${trip[end].name} (${trip[end].country})` : trip[end].name;

/** Envoi vers un autre pays : douane prévue par l'équipe, ou à confirmer par la boutique. */
export const customsText = (option: TripOption) =>
  option.customsCents == null
    ? "Douane à confirmer par la boutique"
    : `+ douane ${formatMoney(option.customsCents, option.currency)}`;

/** Moyens proposés : ceux d'au moins une des routes. */
export const tripModes = (trips: readonly Trip[]) =>
  TRANSPORT_MODES.filter((mode) => trips.some((trip) => trip.options.some((option) => option.mode === mode)));

/** Le moyen choisi, ou celui conseillé s'il n'existe pas sur cette route. */
export const tripOption = (trip: Trip, mode: TransportMode | null | undefined) =>
  trip.options.find((option) => option.mode === mode) ?? trip.options[0];

/** Un montant seulement si tous les poids sont connus, sinon le prix au kilo. */
export function tripPrice(option: TripOption, weight: WeightEstimate | null) {
  if (option.pricePerKgCents == null) return "Sur devis";
  if (option.amountCents != null && weight?.missing === 0) return `≈ ${formatMoney(option.amountCents, option.currency)}`;
  return `${formatMoney(option.pricePerKgCents, option.currency)} / kg`;
}
