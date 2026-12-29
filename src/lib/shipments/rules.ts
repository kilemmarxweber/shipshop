/**
 * Expédition entre villes : étapes, actions permises et montants. Fonctions
 * pures, copiées telles quelles dans l'app mobile (src/shipments.ts).
 *
 * L'argent du transport est versé à la boutique dès que le client a accepté le
 * prix et payé : c'est elle qui paie le transporteur. Il est rendu en entier
 * si l'envoi est annulé avant la remise au transporteur.
 *
 * À l'arrivée, un partenaire Kwetu Shop de la ville reçoit le colis : le client
 * vient le chercher, ou paie une livraison à domicile. Cet argent-là est versé à
 * la société du livreur dès qu'il a pris le colis. Sans partenaire dans la
 * ville, le client retire son colis auprès du transporteur.
 */
import type { ShipmentQuoteStatus, ShipmentStatus } from "@/generated/prisma/enums";

import type { WeightEstimate } from "@/lib/product-measures";
import type { DeliveryKind, Parcel, TransportMode } from "@/lib/transport/rules";

export type { ShipmentQuoteStatus, ShipmentStatus };

/** Un admin n'est que le client de ses propres achats : il ne pèse pas son colis, il ne fixe pas son prix. */
export const OWN_PURCHASE =
  "C’est ton achat : la boutique pèse le colis et fixe le prix du transport. Tu suis tout dans ta commande.";

export const SHIPMENT_STATUS_LABEL: Record<ShipmentStatus, string> = {
  TO_WEIGH: "À peser",
  QUOTED: "Accord du client attendu",
  DECLINED: "Prix refusé",
  READY: "À remettre au transporteur",
  IN_TRANSIT: "En route",
  ARRIVED: "Arrivé à destination",
  AT_PARTNER: "Chez le partenaire",
  TO_DELIVER: "Livreur à affecter",
  DELIVERING: "En livraison",
  RECEIVED: "Reçu",
  CANCELLED: "Annulé",
};

/** Ce que voit le client, du point de vue de ce qu'il attend ou doit faire. */
export const SHIPMENT_BUYER_LABEL: Record<ShipmentStatus, string> = {
  TO_WEIGH: "La boutique prépare et pèse votre colis",
  QUOTED: "Prix du transport à accepter",
  DECLINED: "Prix refusé : la boutique peut en proposer un autre",
  READY: "Transport payé : la boutique remet le colis au transporteur",
  IN_TRANSIT: "Votre colis est en route",
  ARRIVED: "Votre colis est arrivé dans votre ville",
  AT_PARTNER: "Votre colis vous attend au point de retrait",
  TO_DELIVER: "Livraison payée : un livreur va être choisi",
  DELIVERING: "Un livreur s’occupe de votre colis",
  RECEIVED: "Colis reçu",
  CANCELLED: "Envoi annulé",
};

/** Version courte, pour la liste des commandes du client. */
export const SHIPMENT_SHORT_LABEL: Record<ShipmentStatus, string> = {
  TO_WEIGH: "Pesée en cours",
  QUOTED: "Transport à accepter",
  DECLINED: "Prix refusé",
  READY: "Transport payé",
  IN_TRANSIT: "En route",
  ARRIVED: "Arrivé",
  AT_PARTNER: "À retirer",
  TO_DELIVER: "Livraison payée",
  DELIVERING: "En livraison",
  RECEIVED: "Reçu",
  CANCELLED: "Annulé",
};

/** Colis parti : plus d'annulation par le client, transport plus remboursé d'office. */
export const SHIPPED: ReadonlySet<ShipmentStatus> = new Set([
  "IN_TRANSIT",
  "ARRIVED",
  "AT_PARTNER",
  "TO_DELIVER",
  "DELIVERING",
  "RECEIVED",
]);
/** Étapes que suit le partenaire de destination, de l'attente à la remise. */
export const PARTNER_STATUSES: readonly ShipmentStatus[] = [
  "IN_TRANSIT",
  "ARRIVED",
  "AT_PARTNER",
  "TO_DELIVER",
  "DELIVERING",
];
export const OPEN_SHIPMENTS: readonly ShipmentStatus[] = [
  "TO_WEIGH",
  "QUOTED",
  "DECLINED",
  "READY",
  ...PARTNER_STATUSES,
];

export const SHIPMENT_EVENTS = {
  CREATED: "Commande confirmée",
  GROUPED: "Envoi groupé avec une autre boutique",
  COLLECT_RECEIVED: "Colis d'une autre boutique reçu",
  QUOTED: "Poids et prix du transport confirmés",
  WITHDRAWN: "Prix retiré par la boutique",
  ACCEPTED: "Transport accepté et payé",
  DECLINED: "Prix du transport refusé",
  HANDED_OVER: "Colis remis au transporteur",
  ARRIVED: "Colis arrivé dans la ville de destination",
  PARTNER_SET: "Partenaire de destination désigné",
  PARTNER_REMOVED: "Retrait auprès du transporteur",
  PARTNER_RECEIVED: "Colis reçu par le partenaire local",
  DELIVERY_PAID: "Livraison à domicile demandée et payée",
  DELIVERY_REFUNDED: "Livraison à domicile annulée et remboursée",
  COURIER_ASSIGNED: "Livreur local affecté",
  COURIER_PICKED_UP: "Colis récupéré par le livreur",
  OUT_FOR_DELIVERY: "Livraison en cours",
  DELIVERED: "Colis remis par le livreur",
  DELIVERY_FAILED: "Échec de la livraison",
  BACK_AT_PARTNER: "Colis rapporté au point de retrait",
  DELAYED: "Retard signalé",
  PROBLEM: "Problème signalé",
  CODE_CHECKED: "Code du client vérifié au retrait",
  LOSS_DECLARED: "Colis déclaré perdu ou abîmé par le partenaire",
  FREE_RUN: "Nouvel envoi offert : il remplace un colis perdu ou abîmé",
  RECEIVED: "Réception confirmée par le client",
  CONTENT_CHANGED: "Article annulé : colis à peser de nouveau",
  CANCELLED: "Envoi annulé",
  REFUND_DUE: "Remboursement du transport en attente",
  REFUNDED: "Transport remboursé",
} as const;
export type ShipmentEventType = keyof typeof SHIPMENT_EVENTS;

export type ShipmentAction =
  | "quote"
  | "withdraw"
  | "accept"
  | "decline"
  | "hand_over"
  | "arrive"
  | "set_partner"
  | "partner_receive"
  | "request_delivery"
  | "cancel_delivery"
  | "assign_courier"
  | "problem"
  | "check_code"
  | "report_issue"
  | "receive"
  | "refund";

export type ShipmentRole = "BUYER" | "SHOP" | "PARTNER" | "TEAM";
/** Auteur d'un événement : le livreur n'agit que sur sa course. */
export type ShipmentActor = ShipmentRole | "COURIER";
export const ACTOR_LABEL: Record<ShipmentActor, string> = {
  BUYER: "client",
  SHOP: "boutique",
  PARTNER: "partenaire",
  COURIER: "livreur",
  TEAM: "équipe Kwetu Shop",
};

type Rule = { roles: readonly ShipmentRole[]; from: readonly ShipmentStatus[] };

const SHOP: readonly ShipmentRole[] = ["SHOP", "TEAM"];
const PARTNER: readonly ShipmentRole[] = ["PARTNER", "TEAM"];

const RULES: Record<ShipmentAction, Rule> = {
  // READY : le transporteur a trouvé un poids plus élevé, complément à faire accepter.
  quote: { roles: SHOP, from: ["TO_WEIGH", "QUOTED", "DECLINED", "READY"] },
  withdraw: { roles: SHOP, from: ["QUOTED"] },
  accept: { roles: ["BUYER"], from: ["QUOTED"] },
  decline: { roles: ["BUYER"], from: ["QUOTED"] },
  hand_over: { roles: SHOP, from: ["READY"] },
  arrive: { roles: SHOP, from: ["IN_TRANSIT"] },
  // Colis pas encore chez un partenaire : l'équipe peut en désigner un autre.
  set_partner: { roles: ["TEAM"], from: ["IN_TRANSIT", "ARRIVED"] },
  // Dès le départ : le partenaire peut avoir le colis avant que la boutique signale l'arrivée.
  partner_receive: { roles: PARTNER, from: ["IN_TRANSIT", "ARRIVED"] },
  request_delivery: { roles: ["BUYER"], from: ["AT_PARTNER"] },
  cancel_delivery: { roles: ["BUYER", ...PARTNER], from: ["TO_DELIVER", "DELIVERING"] },
  assign_courier: { roles: PARTNER, from: ["TO_DELIVER", "DELIVERING"] },
  problem: { roles: ["SHOP", ...PARTNER], from: ["READY", ...PARTNER_STATUSES] },
  // Au point de retrait : le code du client est vérifié avant qu'on lui donne le colis.
  check_code: { roles: PARTNER, from: ["AT_PARTNER"] },
  // Avant la confirmation seulement. Après, c'est « Signaler un souci » sur la commande.
  report_issue: { roles: ["BUYER"], from: ["ARRIVED", "AT_PARTNER"] },
  // Dès le départ : la boutique peut oublier de signaler l'arrivée.
  receive: { roles: ["BUYER"], from: PARTNER_STATUSES },
  // Avant la remise, annuler la commande rembourse déjà : ceci est l'exception, après.
  refund: { roles: ["TEAM"], from: [...PARTNER_STATUSES, "RECEIVED", "CANCELLED"] },
};

export const roleCan = (action: ShipmentAction, role: ShipmentRole) => RULES[action].roles.includes(role);

export const canAct = (action: ShipmentAction, role: ShipmentRole, status: ShipmentStatus) =>
  roleCan(action, role) && RULES[action].from.includes(status);

export type ShipmentFacts = {
  /** Transport payé et non rendu. */
  paidCents: number;
  hasPartner: boolean;
  /** Le livreur a le colis, ou l'a déjà remis. */
  parcelOut: boolean;
  /** Un livreur s'est déplacé, puis a rapporté le colis. */
  tripMade: boolean;
  /** Le client a signalé un problème au retrait, pas encore levé. */
  issueOpen: boolean;
  /** Nouvel envoi après une perte : le transport ne se paie pas une deuxième fois. */
  freeRun: boolean;
};

/** Pourquoi une action, permise à cette étape, ne l'est pas pour ce colis. Null : elle l'est. */
export function blockedBy(action: ShipmentAction, role: ShipmentRole, facts: ShipmentFacts): string | null {
  if (action === "refund" && facts.paidCents <= 0) return "Aucun transport payé à rembourser";
  if (action === "quote" && facts.freeRun) return "Cet envoi remplace un colis perdu : aucun transport à faire payer";
  if (action === "partner_receive" && !facts.hasPartner) return "Aucun partenaire n'est désigné pour ce colis";
  if (action === "report_issue" && facts.issueOpen) return "Votre signalement est déjà enregistré";
  if (action === "request_delivery") {
    if (facts.parcelOut) return "Le colis vous a été présenté : confirmez la réception";
    if (facts.issueOpen) return "Un problème est signalé sur ce colis : réglez-le avant de payer une livraison";
  }
  if (action === "assign_courier" || action === "cancel_delivery") {
    if (facts.parcelOut) return "Le livreur a déjà le colis : attends son retour ou la remise au client";
    if (action === "cancel_delivery" && role === "BUYER" && facts.tripMade) {
      return "Un livreur s'est déjà déplacé : vois avec le point de retrait pour la suite";
    }
  }
  return null;
}

/** Actions à proposer. */
export function allowedActions(role: ShipmentRole, status: ShipmentStatus, facts: ShipmentFacts) {
  return (Object.keys(RULES) as ShipmentAction[]).filter(
    (action) => canAct(action, role, status) && !blockedBy(action, role, facts),
  );
}

type OrderOnTheWay = {
  courierId: string | null;
  courierPickedUpAt: Date | string | null;
  deliveryStage: string | null;
  pickupReceipt: { scannedAt?: Date | string | null } | null;
};

/** Où en est la livraison à domicile, d'après les commandes encore ouvertes du colis. */
export function courierFacts(orders: readonly OrderOnTheWay[]) {
  const back = (order: OrderOnTheWay) => order.deliveryStage === "RETURNED";
  const out = orders.filter((order) => order.courierId && order.courierPickedUpAt);
  return {
    parcelOut: out.some((order) => !back(order)) || orders.some((order) => order.pickupReceipt?.scannedAt),
    tripMade: out.some(back),
  };
}

/** Ce que le client peut signaler au point de retrait, avant de confirmer la réception. */
export const ISSUE_TYPES = {
  DAMAGED: "Abîmé ou incomplet",
  MISSING: "Introuvable au point de retrait",
  NOT_AS_ORDERED: "Non conforme à ma commande",
} as const;
export type IssueType = keyof typeof ISSUE_TYPES;
export const ISSUE_WISHES = { REFUND: "Remboursement", EXCHANGE: "Échange" } as const;
export type IssueWish = keyof typeof ISSUE_WISHES;

/**
 * Signalement du client encore ouvert. Levé par un nouveau code vérifié (le
 * client accepte de prendre le colis), la réception ou une perte déclarée.
 */
export function openIssue<T extends { type: string; actorRole: string | null }>(events: readonly T[]) {
  for (let i = events.length - 1; i >= 0; i--) {
    const { type, actorRole } = events[i]!;
    if (type === "PROBLEM" && actorRole === "BUYER") return events[i]!;
    if (type === "CODE_CHECKED" || type === "RECEIVED" || type === "LOSS_DECLARED") return null;
  }
  return null;
}

/** Code dicté ou saisi : sans espaces, tirets ni casse, avec ou sans « CS ». */
export function sameCode(typed: string, stored: string) {
  const clean = (value: string) => value.toUpperCase().replace(/[^A-Z0-9]/g, "");
  const [given, expected] = [clean(typed), clean(stored)];
  return given.length > 0 && (given === expected || (expected.startsWith("CS") && given === expected.slice(2)));
}

type QuoteMoney = { status: ShipmentQuoteStatus; dueCents: number };

/** Transport payé et non rendu : devis d'origine et compléments acceptés. */
export const paidCents = (quotes: readonly QuoteMoney[]) =>
  quotes.reduce((sum, quote) => sum + (quote.status === "ACCEPTED" ? quote.dueCents : 0), 0);

/** Prix complet d'un devis : transport, douane et autres frais. */
export const quoteTotal = (quote: { amountCents: number; customsCents: number; feesCents: number }) =>
  quote.amountCents + quote.customsCents + quote.feesCents;

/** Étape où revenir quand aucun prix n'attend plus de réponse. */
export const restingStatus = (paid: number, declined = false): ShipmentStatus =>
  paid > 0 ? "READY" : declined ? "DECLINED" : "TO_WEIGH";

export type ShipmentQuoteView = {
  id: string;
  status: ShipmentQuoteStatus;
  mode: TransportMode;
  providerName: string | null;
  parcels: Parcel[];
  weightGrams: number;
  billableGrams: number;
  /** Null : montant demandé par le transporteur, saisi par la boutique. */
  pricePerKgCents: number | null;
  /** Transport seul. */
  amountCents: number;
  /** Envoi vers un autre pays : douane et formalités. */
  customsCents: number;
  /** Autres frais validés par la boutique, avec leur nom. */
  feesCents: number;
  feesLabel: string | null;
  /** Transport, douane et autres frais. */
  totalCents: number;
  /** À payer en acceptant : le total, ou le complément si une partie est déjà payée. */
  dueCents: number;
  currency: string;
  minDays: number | null;
  maxDays: number | null;
  note: string | null;
  refundDeadline: string | null;
};

/** Livraison à domicile depuis le point de retrait. */
export type FinalDeliveryView = {
  /** Payée par le client et gardée jusqu'à ce que le livreur prenne le colis. 0 : pas demandée. */
  paidCents: number;
  /** Déjà versée à la société du livreur : la rendre la reprend sur son portefeuille. */
  paidOut: boolean;
  currency: string;
  address: string | null;
  commune: string | null;
  courier: { name: string; phone: string | null; stage: string; stageLabel: string } | null;
};

/** Livraison à domicile proposée au client ; montant exact. */
export type DeliveryOfferView = {
  cents: number;
  currency: string;
  commune: string;
  /** Autres boutiques dont le colis, déjà sur place, est livré pour ce prix. */
  covers: string[];
  /** Colis encore en route vers le même point de retrait. */
  later: string[];
};

/** Livreur du partenaire, le plus adapté d'abord. */
export type CourierOption = {
  id: string;
  name: string;
  phone: string;
  activeOrders: number;
  distanceKm: number;
  etaMinutes: number;
};

/** Expédition telle que l'API l'envoie à chacun : client, boutique, partenaire, équipe. */
export type ShipmentView = {
  id: string;
  /** QR à montrer au livreur du partenaire. */
  handoverId: string;
  role: ShipmentRole;
  status: ShipmentStatus;
  kind: DeliveryKind;
  from: string;
  to: string;
  preferredMode: TransportMode;
  shop: { id: string; name: string; logoUrl: string | null };
  /** Partenaire de la ville d'arrivée. Null : retrait auprès du transporteur. */
  partner: { id: string; name: string; address: string; phone: string | null } | null;
  delivery: FinalDeliveryView;
  /** Coordonnées du client : jamais renvoyées au client lui-même. */
  recipient: { name: string; phone: string | null; address: string | null } | null;
  /** `parcel` : même valeur, même colis. `ready` : étiquette marquée prête. */
  orders: { id: string; title: string; image: string | null; quantity: number; parcel?: string; ready?: boolean }[];
  estimatedWeight: WeightEstimate;
  /** Poids confirmé ; le partenaire le voit, sans le prix du transport. */
  parcel: { weightGrams: number; count: number } | null;
  quote: ShipmentQuoteView | null;
  paidCents: number;
  refundedCents: number;
  refundDueCents: number;
  currency: string | null;
  carrierReference: string | null;
  createdAt: string;
  events: {
    id: string;
    label: string;
    note: string | null;
    reference: string | null;
    by: ShipmentActor | null;
    createdAt: string;
  }[];
  actions: ShipmentAction[];
  /** Code à montrer au point de retrait. Seulement pour le client : c'est sa preuve. */
  pickupCode: { code: string; qrPayload: string } | null;
  /** Le partenaire a vérifié ce code : reste la confirmation du client. */
  codeChecked: boolean;
  /** Problème signalé par le client au retrait, pas encore réglé. */
  issue: { note: string; createdAt: string } | null;
  /** Nouvel envoi qui remplace un colis perdu ou abîmé : aucun transport à payer. */
  freeRun: boolean;
  /** Envoi groupé avec d'autres boutiques de la même ville. Null : seul. */
  group: {
    /** Renseigné sur un envoi rattaché : c'est l'autre expédition qui porte le colis. */
    leadId: string | null;
    leadShop: string | null;
    /** Sur l'envoi principal : les boutiques dont le colis doit lui arriver. */
    members: { shop: string; received: boolean }[];
  } | null;
};

type Article = ShipmentView["orders"][number];

/** Le panier fait une commande par unité : une ligne par article, avec sa quantité. */
export function shipmentArticles(orders: readonly Article[]) {
  const lines = new Map<string, { id: string; title: string; quantity: number }>();
  for (const { id, title, quantity } of orders) {
    const line = lines.get(title);
    if (line) line.quantity += quantity;
    else lines.set(title, { id, title, quantity });
  }
  return [...lines.values()];
}

export const articleText = (line: { title: string; quantity: number }) =>
  `${line.quantity > 1 ? `${line.quantity} × ` : ""}${line.title}`;

/** Un bouton d'étiquette par colis, pas par article. */
export function shipmentParcels(orders: readonly Article[]) {
  const parcels = new Map<string, Article[]>();
  for (const order of orders) {
    const key = order.parcel ?? order.id;
    parcels.set(key, [...(parcels.get(key) ?? []), order]);
  }
  return [...parcels.values()].map((rows, index, all) => {
    const units = rows.reduce((sum, row) => sum + row.quantity, 0);
    const name = all.length > 1 ? `Étiquette du colis ${index + 1}` : "Étiquette du colis";
    const ready = rows.every((row) => row.ready);
    return {
      orderId: rows[0]!.id,
      contents: shipmentArticles(rows).map(articleText).join(", "),
      label: `${name} · ${units} article${units > 1 ? "s" : ""}${ready ? " · prête" : ""}`,
    };
  });
}
