/**
 * Demandes d'annulation : tant que le colis n'est pas parti, on annule comme
 * avant. La demande, décidée par l'équipe Kuetu Shop, ne sert que là où
 * l'annulation directe est aujourd'hui refusée.
 */
import { isOrderCancellable } from "@/lib/order-cancel";

export type CancelRole = "BUYER" | "SHOP" | "PLATFORM";

export type CancelSituation =
  /** Annulation immédiate possible. */
  | "DIRECT"
  /** Le livreur a le colis : remboursement à son retour. */
  | "WITH_COURIER"
  /** Parti sans livreur (entre villes) : remboursement à son retour. */
  | "ON_THE_WAY"
  /** Code scanné, réception pas encore confirmée : attendre. */
  | "HANDOVER"
  /** Déjà remis : remboursement après livraison. */
  | "DELIVERED"
  /** Perdu ou abîmé : suivi par le dossier de perte. */
  | "LOSS"
  | "CLOSED";

export type CancelOrderState = {
  status: string;
  courierPickedUpAt: Date | null;
  returnedAt: Date | null;
  escrowReleasedAt: Date | null;
  receipt: { redeemedAt: Date | null; scannedAt: Date | null } | null;
  hasLoss: boolean;
};

export function cancelSituation(order: CancelOrderState, role: CancelRole): CancelSituation {
  const { status } = order;
  if (status === "CANCELLED" || status === "REFUNDED") return "CLOSED";
  if (order.hasLoss) return "LOSS";
  if (order.escrowReleasedAt || status === "DELIVERED" || status === "PICKED_UP") return "DELIVERED";
  if (order.receipt?.redeemedAt || order.receipt?.scannedAt || status === "AWAITING_CONFIRM") {
    return "HANDOVER";
  }
  const withCourier = Boolean(order.courierPickedUpAt && !order.returnedAt);
  // Mêmes refus que l'annulation directe (lib/checkout.ts).
  if (role === "BUYER") {
    if (status === "OUT_FOR_DELIVERY" || (order.courierPickedUpAt && status !== "FAILED")) {
      return withCourier ? "WITH_COURIER" : "ON_THE_WAY";
    }
  } else {
    if (withCourier) return "WITH_COURIER";
    // L'équipe ne rembourse pas un colis encore sur la route.
    if (role === "PLATFORM" && status === "OUT_FOR_DELIVERY" && !order.returnedAt) return "ON_THE_WAY";
  }
  return isOrderCancellable(status, order.receipt?.redeemedAt, order.receipt?.scannedAt)
    ? "DIRECT"
    : "CLOSED";
}

/** Situations où l'acheteur ou la boutique doivent passer par une demande. */
export function needsRequest(situation: CancelSituation) {
  return situation === "WITH_COURIER" || situation === "ON_THE_WAY" || situation === "DELIVERED" || situation === "HANDOVER";
}

export const SITUATION_TEXT: Record<CancelSituation, string> = {
  DIRECT: "Le colis n'est pas parti : l'annulation rembourse tout de suite.",
  WITH_COURIER: "Le livreur a le colis : le remboursement partira quand le Business l'aura repris.",
  ON_THE_WAY: "Le colis est sur la route : le remboursement partira à son retour.",
  HANDOVER: "La remise est en cours de confirmation : la décision attend la réception.",
  DELIVERED: "La commande a été remise : l'acceptation rembourse le client et reprend la somme au vendeur.",
  LOSS: "Colis perdu ou abîmé : le dossier de perte s'en charge.",
  CLOSED: "Commande déjà annulée ou remboursée.",
};

export const CANCEL_REQUEST_STATUS_LABEL: Record<string, string> = {
  PENDING: "En attente",
  APPROVED: "Acceptée, retour du colis attendu",
  DONE: "Acceptée",
  REJECTED: "Refusée",
  WITHDRAWN: "Retirée",
};
