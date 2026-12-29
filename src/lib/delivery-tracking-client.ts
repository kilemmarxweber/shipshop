/**
 * Côté navigateur : types et formats de la vue de suivi renvoyée par
 * `GET /api/orders/{id}/tracking` (voir `src/lib/delivery/tracking.ts`).
 * Même logique que l'app mobile (`ShipShop/src/tracking.ts`).
 */
import { lossTitle, type LossView } from "@/lib/loss-view";

export type DeliveryStage =
  | "PENDING"
  | "ASSIGNED"
  | "COURIER_ARRIVING_AT_STORE"
  | "PICKED_UP"
  | "IN_TRANSIT"
  | "NEAR_DESTINATION"
  | "ARRIVED"
  | "DELIVERED"
  | "DELIVERY_FAILED"
  | "RETURNED"
  | "CANCELLED";

export type LatLng = { lat: number; lng: number };

export type TrackingView = {
  /** Qui regarde : l'acheteur peut écrire au livreur. */
  viewer?: "buyer" | "courier" | "shop" | "admin";
  order: {
    id: string;
    ref: string;
    status: string;
    fulfillmentType: "DELIVERY" | "PICKUP";
    createdAt: string;
    product: { title: string; image: string | null };
    deliveryAddress: string | null;
  };
  shop: {
    id: string;
    name: string;
    slug: string;
    logoUrl: string | null;
    location: { lat: number | null; lng: number | null };
  };
  stage: DeliveryStage;
  stageLabel: string;
  /** Colis déclaré perdu ou abîmé (absent : ancien serveur). */
  loss?: LossView | null;
  live: boolean;
  destination: LatLng | null;
  position:
    | (LatLng & { heading: number | null; recordedAt: string; stale: boolean })
    | null;
  route: { path: LatLng[]; distanceM: number; etaMinutes: number; source: string } | null;
  distanceM: number | null;
  distanceKind?: "road" | "straight";
  etaMinutes: number | null;
  etaAt: string | null;
  /** live : GPS du livreur ; plan : estimation avant récupération du colis. */
  etaKind?: "live" | "plan" | null;
  proximityLevel: number;
  courier: {
    name: string;
    photoUrl: string | null;
    phone: string | null;
    /** Le livreur a l'app : discussion possible dans Kwetu Shop. */
    inApp?: boolean;
  } | null;
  timeline: {
    key: DeliveryStage;
    label: string;
    done: boolean;
    current: boolean;
    at: string | null;
  }[];
  history: {
    id: string;
    stage: string | null;
    status: string;
    label: string | null;
    note: string | null;
    at: string;
  }[];
  proofs: { id: string; kind: string; url: string | null; createdAt: string }[];
};

const ACTIVE: DeliveryStage[] = [
  "ASSIGNED",
  "COURIER_ARRIVING_AT_STORE",
  "PICKED_UP",
  "IN_TRANSIT",
  "NEAR_DESTINATION",
  "ARRIVED",
];

export function isActiveStage(stage: DeliveryStage | undefined) {
  return Boolean(stage && ACTIVE.includes(stage));
}

export function isFailedStage(stage: DeliveryStage | undefined) {
  return stage === "DELIVERY_FAILED" || stage === "RETURNED" || stage === "CANCELLED";
}

/** Rafraîchit vite pendant la course, lentement avant, plus du tout après. */
export function trackingRefreshMs(view: TrackingView | null): number | null {
  if (!view) return 10_000;
  if (view.position && isActiveStage(view.stage)) return 4_000;
  if (isActiveStage(view.stage) || view.stage === "PENDING") return 15_000;
  return null;
}

export function formatDistanceM(meters: number | null | undefined) {
  if (meters == null) return null;
  if (meters < 1000) return `${Math.max(10, Math.round(meters / 10) * 10)} m`;
  return `${(meters / 1000).toFixed(1).replace(".", ",")} km`;
}

/** Ce que mesure la distance : au paiement à vol d'oiseau, au suivi par la route. */
export function etaTitle(view: Pick<TrackingView, "distanceM" | "distanceKind">) {
  if (view.distanceM == null || !view.distanceKind) return "Livraison estimée";
  return view.distanceKind === "road" ? "Livraison estimée, par la route" : "Livraison estimée, à vol d’oiseau";
}

export function formatEtaMin(minutes: number | null | undefined) {
  if (minutes == null) return null;
  if (minutes < 1) return "< 1 min";
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

export function riderHeadline(stage: DeliveryStage, status?: string, loss?: LossView | null) {
  // La boutique n'a personne à rappeler : la société de livraison règle la perte.
  if (loss) return { title: lossTitle(loss), sub: "" };
  switch (stage) {
    case "PENDING":
      return status === "FULFILLING"
        ? { title: "Commande en préparation", sub: "Un livreur sera attribué ensuite" }
        : { title: "Recherche d’un livreur", sub: "La boutique prépare votre commande" };
    case "ASSIGNED":
      return { title: "Livreur assigné", sub: "Il va récupérer votre colis" };
    case "COURIER_ARRIVING_AT_STORE":
      return { title: "Le livreur va à la boutique", sub: "Récupération de votre colis" };
    case "PICKED_UP":
      return { title: "Colis récupéré", sub: "Le livreur va bientôt partir" };
    case "IN_TRANSIT":
      return { title: "Le livreur est en route", sub: "Votre commande arrive vers vous" };
    case "NEAR_DESTINATION":
      return { title: "Votre livreur approche", sub: "Préparez-vous à le recevoir" };
    case "ARRIVED":
      return { title: "Votre livreur est là", sub: "Présentez votre QR de remise" };
    case "DELIVERED":
      return { title: "Colis remis", sub: "Merci pour votre commande" };
    case "DELIVERY_FAILED":
      return { title: "Livraison non aboutie", sub: "La boutique va vous contacter" };
    case "RETURNED":
      return { title: "Colis retourné", sub: "Le colis est revenu à la boutique" };
    default:
      return { title: "Livraison annulée", sub: "" };
  }
}
