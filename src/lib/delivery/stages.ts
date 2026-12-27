/**
 * Machine d'états de la livraison (une commande DELIVERY = une livraison).
 *
 * `Order.status` reste la source de vérité pour le paiement / séquestre et
 * pour les écrans existants. `Order.deliveryStage` ajoute les étapes fines
 * (arrivée boutique, colis récupéré, proche, arrivé). Pour les commandes
 * anciennes ou mises à jour par les routes historiques, l'étape est déduite
 * de `status` : on ne casse rien.
 */

export const DELIVERY_STAGES = [
  "PENDING",
  "ASSIGNED",
  "COURIER_ARRIVING_AT_STORE",
  "PICKED_UP",
  "IN_TRANSIT",
  "NEAR_DESTINATION",
  "ARRIVED",
  "DELIVERED",
  "DELIVERY_FAILED",
  "RETURNED",
  "CANCELLED",
] as const;

export type DeliveryStage = (typeof DELIVERY_STAGES)[number];

/** Ordre de progression normale (les étapes terminales d'échec sont à part). */
const RANK: Record<DeliveryStage, number> = {
  PENDING: 0,
  ASSIGNED: 1,
  COURIER_ARRIVING_AT_STORE: 2,
  PICKED_UP: 3,
  IN_TRANSIT: 4,
  NEAR_DESTINATION: 5,
  ARRIVED: 6,
  DELIVERED: 7,
  DELIVERY_FAILED: 8,
  RETURNED: 9,
  CANCELLED: 10,
};

export const TERMINAL_STAGES: ReadonlySet<DeliveryStage> = new Set([
  "DELIVERED",
  "RETURNED",
  "CANCELLED",
]);

/** Étapes où la position du livreur est partagée avec l'acheteur. */
export const TRACKED_STAGES: ReadonlySet<DeliveryStage> = new Set([
  "PICKED_UP",
  "IN_TRANSIT",
  "NEAR_DESTINATION",
  "ARRIVED",
]);

/** Étapes où le téléphone du livreur doit envoyer sa position. */
export const GPS_ACTIVE_STAGES: ReadonlySet<DeliveryStage> = new Set([
  "ASSIGNED",
  "COURIER_ARRIVING_AT_STORE",
  "PICKED_UP",
  "IN_TRANSIT",
  "NEAR_DESTINATION",
  "ARRIVED",
]);

export function isDeliveryStage(value: unknown): value is DeliveryStage {
  return (
    typeof value === "string" &&
    (DELIVERY_STAGES as readonly string[]).includes(value)
  );
}

/** Étape déduite du statut historique. */
export function stageFromStatus(status: string): DeliveryStage {
  switch (status) {
    case "PAID":
      return "PENDING";
    case "ASSIGNED":
    case "FULFILLING":
      return "ASSIGNED";
    case "OUT_FOR_DELIVERY":
      return "IN_TRANSIT";
    case "AWAITING_CONFIRM":
    case "DELIVERED":
    case "PICKED_UP":
      return "DELIVERED";
    case "FAILED":
      return "DELIVERY_FAILED";
    case "CANCELLED":
    case "REFUNDED":
      return "CANCELLED";
    default:
      return "PENDING";
  }
}

/**
 * Étape courante : l'étape stockée sauf si le statut (modifié par une route
 * historique : vendeur, admin, remise QR) l'a dépassée ou l'a rendue caduque.
 */
export function currentStage(order: {
  status: string;
  deliveryStage?: string | null;
  courierId?: string | null;
}): DeliveryStage {
  // La boutique prépare, mais personne n'est encore attribué.
  const legacy =
    order.status === "FULFILLING" && order.courierId === null
      ? "PENDING"
      : stageFromStatus(order.status);
  if (legacy === "CANCELLED") return "CANCELLED";
  if (legacy === "DELIVERED") return "DELIVERED";
  const stored = isDeliveryStage(order.deliveryStage)
    ? order.deliveryStage
    : null;
  // Livreur retiré par le vendeur : on repart de PENDING.
  if (!order.courierId && legacy === "PENDING") {
    return stored === "DELIVERY_FAILED" || stored === "RETURNED"
      ? stored
      : "PENDING";
  }
  if (!stored) return legacy;
  if (stored === "DELIVERY_FAILED" || stored === "RETURNED") return stored;
  if (legacy === "DELIVERY_FAILED") return legacy;
  return RANK[legacy] > RANK[stored] ? legacy : stored;
}

export type CourierAction =
  | "accept"
  | "arrive_store"
  | "pickup"
  | "start"
  | "arrive"
  | "deliver"
  | "fail"
  | "return";

export const COURIER_ACTIONS: readonly CourierAction[] = [
  "accept",
  "arrive_store",
  "pickup",
  "start",
  "arrive",
  "deliver",
  "fail",
  "return",
];

type Rule = { from: readonly DeliveryStage[]; to: DeliveryStage };

/**
 * Transitions autorisées pour le livreur assigné.
 * `start` accepte ASSIGNED / ARRIVING pour les livreurs qui sautent l'étape
 * « colis récupéré » : le serveur l'enregistre alors automatiquement.
 */
export const COURIER_RULES: Record<CourierAction, Rule> = {
  accept: { from: ["ASSIGNED"], to: "COURIER_ARRIVING_AT_STORE" },
  arrive_store: {
    from: ["ASSIGNED", "COURIER_ARRIVING_AT_STORE"],
    to: "COURIER_ARRIVING_AT_STORE",
  },
  pickup: {
    from: ["ASSIGNED", "COURIER_ARRIVING_AT_STORE"],
    to: "PICKED_UP",
  },
  start: {
    from: ["ASSIGNED", "COURIER_ARRIVING_AT_STORE", "PICKED_UP"],
    to: "IN_TRANSIT",
  },
  arrive: { from: ["IN_TRANSIT", "NEAR_DESTINATION"], to: "ARRIVED" },
  deliver: {
    from: ["IN_TRANSIT", "NEAR_DESTINATION", "ARRIVED", "DELIVERED"],
    to: "DELIVERED",
  },
  fail: {
    from: [
      "ASSIGNED",
      "COURIER_ARRIVING_AT_STORE",
      "PICKED_UP",
      "IN_TRANSIT",
      "NEAR_DESTINATION",
      "ARRIVED",
    ],
    to: "DELIVERY_FAILED",
  },
  return: { from: ["DELIVERY_FAILED"], to: "RETURNED" },
};

export function canTransition(
  stage: DeliveryStage,
  action: CourierAction,
): boolean {
  return COURIER_RULES[action].from.includes(stage);
}

/** Transition système (GPS) vers « proche ». */
export function canMarkNear(stage: DeliveryStage) {
  return stage === "IN_TRANSIT";
}

export function stageRank(stage: DeliveryStage) {
  return RANK[stage];
}

/** Colis pris chez un partenaire de destination, pas à la boutique. */
const PARTNER_STAGE_LABEL_FR: Partial<Record<DeliveryStage, string>> = {
  COURIER_ARRIVING_AT_STORE: "Livreur vers le point de retrait",
  RETURNED: "Rapportée au point de retrait",
};

export const stageLabel = (stage: DeliveryStage, atPartner: boolean) =>
  (atPartner ? PARTNER_STAGE_LABEL_FR[stage] : undefined) ?? STAGE_LABEL_FR[stage];

export const STAGE_LABEL_FR: Record<DeliveryStage, string> = {
  PENDING: "Commande confirmée",
  ASSIGNED: "Livreur assigné",
  COURIER_ARRIVING_AT_STORE: "Livreur vers la boutique",
  PICKED_UP: "Colis récupéré",
  IN_TRANSIT: "En route",
  NEAR_DESTINATION: "Livreur proche",
  ARRIVED: "Livreur arrivé",
  DELIVERED: "Livrée",
  DELIVERY_FAILED: "Livraison échouée",
  RETURNED: "Retournée à la boutique",
  CANCELLED: "Annulée",
};
