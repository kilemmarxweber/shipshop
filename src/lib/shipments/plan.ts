import { quoteShipping, ShippingUnavailableError, type ShippingQuote, type ShippingQuoteInput } from "@/lib/shipping";
import type { TransportRouteKind } from "@/generated/prisma/client";
import { prisma, withDbRetry } from "@/lib/prisma";
import { addShipmentEvent, type Tx } from "@/lib/shipments/money";
import type { Parcel, TransportMode } from "@/lib/transport/rules";
import { estimateTransport, type TransportEstimate } from "@/lib/transport/service";

export type DeliveryPlan = { local: ShippingQuote; trip: null } | { local: null; trip: TransportEstimate };

/**
 * Livraison locale, ou envoi vers une autre ville, du pays ou d'un autre pays,
 * si l'équipe a ouvert la route avec au moins un moyen de transport. Sinon, le
 * refus habituel.
 */
export async function planDelivery(
  input: ShippingQuoteInput,
  parcels: Parcel[] | null = null,
  /** L'acheteur accepte un prix fixé par la boutique quand aucune route n'existe. */
  onQuote = false,
): Promise<DeliveryPlan> {
  try {
    return { local: await quoteShipping(input), trip: null };
  } catch (error) {
    if (!(error instanceof ShippingUnavailableError) || !error.trip) throw error;
    if (error.code !== "INTERCITY" && error.code !== "INTERNATIONAL") throw error;
    const trip = await estimateTransport({ ...error.trip, parcels, onQuote });
    // Route absente : comptée même quand l'achat passe sur devis.
    if (trip && (!trip.covered || trip.onQuote)) await noteUncovered(error.trip);
    if (!trip?.covered) {
      if (trip?.onQuote) error.canRequestQuote = true;
      throw error;
    }
    return { local: null, trip };
  }
}

/** Trajet demandé sans route ouverte : compté pour que l'équipe sache où en ouvrir. */
async function noteUncovered(pair: { fromCityId: string; toCityId: string }) {
  try {
    await withDbRetry(() =>
      prisma.uncoveredRoute.upsert({
        where: { fromCityId_toCityId: pair },
        create: pair,
        update: { requests: { increment: 1 }, lastAt: new Date() },
      }),
    );
  } catch (error) {
    // Le client doit voir le refus, même si le compteur n'a pas pu être écrit.
    console.error("[uncovered-route]", error);
  }
}

/**
 * Moyen de transport d'une commande. Le client doit l'avoir choisi : il sait
 * alors que le transport se paie après la pesée. Une ancienne version de l'app,
 * qui ne montre pas ce choix, ne peut donc pas commander vers une autre ville.
 * Panier de plusieurs boutiques : si ce moyen n'existe pas sur une des routes,
 * on prend celui conseillé ; le prix sera de toute façon à accepter.
 */
export function chooseMode(trip: TransportEstimate, wanted?: TransportMode | null) {
  if (!wanted) {
    throw new Error(
      `Cette boutique est à ${trip.from.name}. Choisis le moyen de transport vers ${trip.to.name} (mets l'application à jour si le choix n'apparaît pas).`,
    );
  }
  return trip.options.find((option) => option.mode === wanted)?.mode ?? trip.options[0]!.mode;
}

/** Réponse aux actions de la livraison locale (livreur, statut, scan du QR). */
export const SHIPMENT_ORDER_ERROR =
  "Cette commande part vers une autre ville avec un transporteur : suis-la dans « Expéditions ».";

export async function hasShipment(handoverId: string | null) {
  if (!handoverId) return false;
  return (await withDbRetry(() => prisma.shipment.count({ where: { handoverId } }))) > 0;
}

/**
 * Nouvel envoi d'un colis perdu ou abîmé : même trajet, rien à peser ni à
 * payer, la boutique peut le remettre dès qu'il est prêt.
 */
export async function openFreeRun(
  tx: Tx,
  input: {
    handoverId: string;
    shopId: string;
    buyerId: string;
    from: { fromCityId: string; toCityId: string; kind: TransportRouteKind; preferredMode: TransportMode };
    /** La société qui refait la course. Null : un autre partenaire sera désigné au départ. */
    partnerId: string | null;
  },
) {
  const { handoverId, shopId, buyerId, from, partnerId } = input;
  const shipment = await tx.shipment.create({
    data: {
      handoverId,
      shopId,
      buyerId,
      fromCityId: from.fromCityId,
      toCityId: from.toCityId,
      kind: from.kind,
      preferredMode: from.preferredMode,
      partnerId,
      status: "READY",
    },
  });
  await addShipmentEvent(tx, { shipmentId: shipment.id, type: "FREE_RUN", actorUserId: null });
  return shipment;
}

/** Ouvre l'expédition d'une commande payée : la boutique doit peser le colis. */
export async function openShipment(
  tx: Tx,
  input: { handoverId: string; shopId: string; buyerId: string; trip: TransportEstimate; mode: TransportMode },
) {
  const { handoverId, shopId, buyerId, trip, mode } = input;
  if (trip.kind === "LOCAL") throw new Error("Livraison locale : pas d'expédition");
  const shipment = await tx.shipment.create({
    data: {
      handoverId,
      shopId,
      buyerId,
      fromCityId: trip.from.id,
      toCityId: trip.to.id,
      kind: trip.kind,
      preferredMode: mode,
    },
  });
  await addShipmentEvent(tx, { shipmentId: shipment.id, type: "CREATED", actorUserId: buyerId });
  return shipment;
}
