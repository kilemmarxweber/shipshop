/**
 * ShipDeal 2.0 — machine à états d'une précommande payée.
 *
 * `ShipDeal.status` garde le cycle de négociation (… → PAID) ; une fois une
 * précommande payée, `ShipDeal.stage` porte la suite :
 *
 *   SUPPLY_PENDING → SUPPLYING → PARTIALLY_RECEIVED → RECEIVED → READY
 *     → (retrait) FULFILLMENT_SELECTED → COMPLETED
 *     → (livraison) DELIVERY_REQUESTED → DELIVERY_FEE_PENDING
 *                   → FULFILLMENT_SELECTED → COMPLETED
 *
 * Sorties : CANCEL_REQUESTED, CANCELLED, UNAVAILABLE, REFUNDED.
 * Le retard n'est pas une étape : `delayedAt` + événement SUPPLY_DELAYED.
 *
 * Aucune route ne fixe une étape directement : chaque changement passe par
 * `assertStageTransition(from, to, actor)`.
 */
import type { ShipDealStage } from "@/generated/prisma/enums";

export type PreorderActor = "BUYER" | "SELLER" | "SYSTEM";

export const PREORDER_STAGES = [
  "SUPPLY_PENDING",
  "SUPPLYING",
  "PARTIALLY_RECEIVED",
  "RECEIVED",
  "READY",
  "DELIVERY_REQUESTED",
  "DELIVERY_FEE_PENDING",
  "FULFILLMENT_SELECTED",
  "COMPLETED",
  "UNAVAILABLE",
  "CANCEL_REQUESTED",
  "CANCELLED",
  "REFUNDED",
] as const satisfies readonly ShipDealStage[];

export type PreorderStage = (typeof PREORDER_STAGES)[number];

/** Étapes où le produit n'est pas encore entre les mains de l'acheteur. */
const BEFORE_HANDOVER: PreorderStage[] = [
  "SUPPLY_PENDING",
  "SUPPLYING",
  "PARTIALLY_RECEIVED",
  "RECEIVED",
  "READY",
  "DELIVERY_REQUESTED",
  "DELIVERY_FEE_PENDING",
];

type Rule = { to: PreorderStage; by: PreorderActor[] };

const S: PreorderActor[] = ["SYSTEM"];
const SELLER: PreorderActor[] = ["SELLER", "SYSTEM"];
const BUYER: PreorderActor[] = ["BUYER"];

/** Sorties communes à toute étape avant la remise. */
const EXITS: Rule[] = [
  { to: "CANCEL_REQUESTED", by: BUYER },
  { to: "CANCELLED", by: SELLER },
];

const RULES: Record<PreorderStage, Rule[]> = {
  SUPPLY_PENDING: [
    { to: "SUPPLYING", by: SELLER },
    { to: "PARTIALLY_RECEIVED", by: S },
    { to: "RECEIVED", by: S },
    { to: "UNAVAILABLE", by: SELLER },
    ...EXITS,
  ],
  SUPPLYING: [
    { to: "SUPPLY_PENDING", by: SELLER },
    { to: "PARTIALLY_RECEIVED", by: S },
    { to: "RECEIVED", by: S },
    { to: "UNAVAILABLE", by: SELLER },
    ...EXITS,
  ],
  PARTIALLY_RECEIVED: [
    { to: "RECEIVED", by: S },
    // désattribution (correction) : retour en attente d'unités
    { to: "SUPPLYING", by: S },
    { to: "SUPPLY_PENDING", by: S },
    { to: "UNAVAILABLE", by: SELLER },
    ...EXITS,
  ],
  RECEIVED: [
    // manuel (vendeur) ou automatique (boutique en mode auto)
    { to: "READY", by: SELLER },
    // désattribution (correction) : partielle ou totale
    { to: "PARTIALLY_RECEIVED", by: S },
    { to: "SUPPLYING", by: S },
    { to: "SUPPLY_PENDING", by: S },
    ...EXITS,
  ],
  READY: [
    // retrait : la commande de remise (QR) est créée tout de suite
    { to: "FULFILLMENT_SELECTED", by: BUYER },
    { to: "DELIVERY_REQUESTED", by: BUYER },
    // colis à revoir (défaut constaté) : retour au contrôle
    { to: "RECEIVED", by: ["SELLER"] },
    ...EXITS,
  ],
  DELIVERY_REQUESTED: [
    { to: "DELIVERY_FEE_PENDING", by: SELLER },
    // demande retirée par l'acheteur ou refusée par le vendeur
    { to: "READY", by: ["BUYER", "SELLER"] },
    ...EXITS,
  ],
  DELIVERY_FEE_PENDING: [
    // frais acceptés ET payés (paiement séparé du produit)
    { to: "FULFILLMENT_SELECTED", by: BUYER },
    // frais refusés : l'acheteur peut choisir le retrait ou redemander
    { to: "READY", by: BUYER },
    // nouveau devis
    { to: "DELIVERY_REQUESTED", by: ["SELLER"] },
    ...EXITS,
  ],
  FULFILLMENT_SELECTED: [
    { to: "COMPLETED", by: S },
    // commande de remise annulée et remboursée par le moteur de commandes
    // (produit + livraison) : la précommande se clôt
    { to: "CANCELLED", by: S },
  ],
  CANCEL_REQUESTED: [
    { to: "CANCELLED", by: SELLER },
    // refus du vendeur : retour à l'étape précédente (gardée dans l'événement)
    ...BEFORE_HANDOVER.map((to) => ({ to, by: ["SELLER"] as PreorderActor[] })),
  ],
  UNAVAILABLE: [{ to: "REFUNDED", by: S }],
  CANCELLED: [{ to: "REFUNDED", by: S }],
  // remboursement après remise, décidé par l'équipe Kwetu Shop
  COMPLETED: [{ to: "REFUNDED", by: S }],
  REFUNDED: [],
};

export const TERMINAL_PREORDER_STAGES: ReadonlySet<PreorderStage> = new Set([
  "COMPLETED",
  "REFUNDED",
]);

export type PreorderStageError = Error & { code: string; status: number };

function stageError(message: string, code: string, status: number) {
  const err = new Error(message) as PreorderStageError;
  err.code = code;
  err.status = status;
  return err;
}

export function isPreorderStage(value: unknown): value is PreorderStage {
  return (
    typeof value === "string" &&
    (PREORDER_STAGES as readonly string[]).includes(value)
  );
}

export function canTransitionStage(
  from: PreorderStage,
  to: PreorderStage,
  actor: PreorderActor,
) {
  if (from === to) return false;
  return RULES[from].some((rule) => rule.to === to && rule.by.includes(actor));
}

/**
 * Refuse toute transition non prévue, ou demandée par le mauvais rôle.
 * L'erreur a la forme de `ShipDealError` (`code` + `status`).
 */
export function assertStageTransition(
  from: PreorderStage,
  to: PreorderStage,
  actor: PreorderActor,
) {
  if (from === to) {
    throw stageError(`Déjà à l'étape ${to}`, "SAME_STAGE", 409);
  }
  const target = RULES[from].find((rule) => rule.to === to);
  if (!target) {
    throw stageError(
      `Étape ${from} → ${to} interdite`,
      "INVALID_STAGE",
      409,
    );
  }
  if (!target.by.includes(actor)) {
    throw stageError(
      `Étape ${from} → ${to} non autorisée pour ce rôle`,
      "FORBIDDEN_STAGE",
      403,
    );
  }
}

/** Étapes qu'un rôle peut atteindre depuis `from` (boutons d'action). */
export function nextStagesFor(from: PreorderStage, actor: PreorderActor) {
  return RULES[from]
    .filter((rule) => rule.by.includes(actor))
    .map((rule) => rule.to);
}

/**
 * Étape d'approvisionnement déduite des unités attribuées. N'est utilisée
 * que tant que la précommande n'a pas dépassé RECEIVED.
 */
export function stageForAllocation(input: {
  allocatedQty: number;
  quantity: number;
  hasSupply: boolean;
}): PreorderStage {
  const quantity = Math.max(1, Math.floor(input.quantity));
  const allocated = Math.max(0, Math.floor(input.allocatedQty));
  if (allocated > quantity) {
    throw stageError(
      "Plus d'unités attribuées que d'unités payées",
      "OVER_ALLOCATED",
      409,
    );
  }
  if (allocated === quantity) return "RECEIVED";
  if (allocated > 0) return "PARTIALLY_RECEIVED";
  return input.hasSupply ? "SUPPLYING" : "SUPPLY_PENDING";
}

/** Étapes où l'attribution d'unités reste possible. */
export const ALLOCATABLE_STAGES: ReadonlySet<PreorderStage> = new Set([
  "SUPPLY_PENDING",
  "SUPPLYING",
  "PARTIALLY_RECEIVED",
]);

/**
 * Une notification « colis prêt » ne part que si toutes les unités payées
 * sont physiquement reçues, contrôlées et attribuées à CET acheteur.
 */
export function canDeclareReady(input: {
  stage: PreorderStage;
  allocatedQty: number;
  quantity: number;
}) {
  return input.stage === "RECEIVED" && input.allocatedQty === input.quantity;
}

/** Annulation possible (demande acheteur ou décision vendeur). */
export function isCancellableStage(stage: PreorderStage) {
  return BEFORE_HANDOVER.includes(stage) || stage === "CANCEL_REQUESTED";
}
