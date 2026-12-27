/**
 * Étape d'une commande telle qu'on l'affiche : une seule règle pour la liste,
 * la page de la commande et l'espace vendeur. Copie à l'identique dans
 * l'app : ShipShop/src/order-step.ts.
 *
 * `status` suit l'argent, `deliveryStage` suit le colis. Lus séparément, la
 * liste disait « Livreur assigné » pendant que la page disait « En route ».
 */
export const ORDER_STEPS = [
  "PAID",
  "FULFILLING",
  "ASSIGNED",
  "COURIER_TO_SHOP",
  "COLLECTED",
  "OUT_FOR_DELIVERY",
  "NEAR",
  "ARRIVED",
  "READY_FOR_PICKUP",
  "AWAITING_CONFIRM",
  "PICKED_UP",
  "DELIVERED",
  "FAILED",
  "RETURNED",
  "REFUNDED",
  "CANCELLED",
  /** Statut inconnu de cette version : un mot neutre, jamais le code. */
  "OTHER",
] as const;

export type OrderStep = (typeof ORDER_STEPS)[number];

export type StepOrder = {
  status: string;
  fulfillmentType?: string | null;
  deliveryStage?: string | null;
  /** null : aucun livreur ; absent : non fourni par l'API. */
  courierId?: string | null;
};

/** Statuts qui disent déjà tout, quelle que soit l'étape du colis. */
const SETTLED: readonly OrderStep[] = [
  "AWAITING_CONFIRM",
  "PICKED_UP",
  "DELIVERED",
  "REFUNDED",
  "CANCELLED",
];

/** Le colis roule vers le client. */
const MOVING: readonly OrderStep[] = ["OUT_FOR_DELIVERY", "NEAR", "ARRIVED"];

/** Étape du colis (`deliveryStage`) → étape affichée. */
const PARCEL_STEP: Record<string, OrderStep> = {
  ASSIGNED: "ASSIGNED",
  COURIER_ARRIVING_AT_STORE: "COURIER_TO_SHOP",
  PICKED_UP: "COLLECTED",
  IN_TRANSIT: "OUT_FOR_DELIVERY",
  NEAR_DESTINATION: "NEAR",
  ARRIVED: "ARRIVED",
  DELIVERED: "AWAITING_CONFIRM",
  DELIVERY_FAILED: "FAILED",
  RETURNED: "RETURNED",
  CANCELLED: "CANCELLED",
};

export function orderStep(order: StepOrder): OrderStep {
  const status = ORDER_STEPS.find((step) => step === order.status) ?? "OTHER";
  if (order.fulfillmentType !== "DELIVERY" || status === "OTHER" || SETTLED.includes(status)) {
    return status;
  }
  const parcel = PARCEL_STEP[order.deliveryStage ?? ""];
  if (parcel === "RETURNED" || parcel === "FAILED") return parcel;
  if (status === "FAILED") return status;
  if (status === "OUT_FOR_DELIVERY") {
    // La boutique ou le transporteur a fait partir le colis : jamais en arrière.
    return parcel && (MOVING.includes(parcel) || SETTLED.includes(parcel)) ? parcel : status;
  }
  // Livreur retiré ou pas encore choisi : l'ancienne étape du colis ne vaut plus.
  if (order.courierId === null) return status === "ASSIGNED" ? "PAID" : status;
  if (parcel) return parcel;
  return order.courierId && status === "FULFILLING" ? "ASSIGNED" : status;
}

/** 2e pastille du suivi : prêt au comptoir (retrait) ou colis vraiment parti (livraison). */
export function isTransitStepActive(order: StepOrder & { escrowReleasedAt?: string | null }) {
  const step = orderStep(order);
  if (order.escrowReleasedAt || ["AWAITING_CONFIRM", "PICKED_UP", "DELIVERED"].includes(step)) {
    return true;
  }
  return order.fulfillmentType === "PICKUP" ? step === "READY_FOR_PICKUP" : MOVING.includes(step);
}
