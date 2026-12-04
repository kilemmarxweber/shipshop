/**
 * Modèles de notifications de livraison. Français par défaut ; ajouter une
 * langue = ajouter une entrée dans DICTIONARY (la clé `locale` de l'utilisateur
 * est lue sur `User.locale`).
 */

export const DELIVERY_EVENTS = [
  "DELIVERY_ASSIGNED",
  "DELIVERY_COURIER_AT_STORE",
  "DELIVERY_PICKED_UP",
  "DELIVERY_STARTED",
  "DELIVERY_NEAR_DESTINATION",
  "DELIVERY_ARRIVED",
  "DELIVERY_COMPLETED",
  "DELIVERY_DELAYED",
  "DELIVERY_FAILED",
  "DELIVERY_CANCELLED",
  "DELIVERY_RETURNED",
  "COURIER_NEW_JOB",
  "ORDER_PICKUP_READY",
  "ORDER_PICKED_UP",
  "ORDER_CONFIRM_RECEIPT",
] as const;

export type DeliveryEventType = (typeof DELIVERY_EVENTS)[number];

export type DeliveryVars = {
  courier: string;
  product: string;
  shop: string;
  eta: string;
  distance: string;
  reason: string;
};

type Template = { title: string; body: string };

const FR: Record<DeliveryEventType, Template> = {
  DELIVERY_ASSIGNED: {
    title: "Livreur assigné",
    body: "{courier} va livrer {product}.",
  },
  DELIVERY_COURIER_AT_STORE: {
    title: "Livreur à la boutique",
    body: "{courier} est chez {shop} pour récupérer votre colis.",
  },
  DELIVERY_PICKED_UP: {
    title: "Colis récupéré",
    body: "{courier} a récupéré votre colis chez {shop}.",
  },
  DELIVERY_STARTED: {
    title: "Votre colis est en route",
    body: "{courier} est en route. Arrivée estimée : ~{eta}.",
  },
  DELIVERY_NEAR_DESTINATION: {
    title: "Votre livreur approche",
    body: "{courier} est à {distance}. Arrivée dans ~{eta}.",
  },
  DELIVERY_ARRIVED: {
    title: "Votre livreur est là",
    body: "{courier} est arrivé. Présentez votre QR de remise.",
  },
  DELIVERY_COMPLETED: {
    title: "Colis remis",
    body: "Confirmez la réception de {product} pour clôturer la commande.",
  },
  DELIVERY_DELAYED: {
    title: "Petit retard",
    body: "Nouvelle arrivée estimée : ~{eta}. Merci de votre patience.",
  },
  DELIVERY_FAILED: {
    title: "Livraison non aboutie",
    body: "{product} n'a pas pu être livré : {reason}. La boutique va vous contacter.",
  },
  DELIVERY_CANCELLED: {
    title: "Livraison annulée",
    body: "La livraison de {product} a été annulée.",
  },
  DELIVERY_RETURNED: {
    title: "Colis retourné",
    body: "{product} a été retourné à {shop}.",
  },
  COURIER_NEW_JOB: {
    title: "Nouvelle course",
    body: "{shop} · {product}",
  },
  ORDER_PICKUP_READY: {
    title: "Prêt au retrait",
    body: "{product} vous attend chez {shop}.",
  },
  ORDER_PICKED_UP: {
    title: "Colis retiré",
    body: "{product} a bien été retiré chez {shop}.",
  },
  ORDER_CONFIRM_RECEIPT: {
    title: "Confirmer la réception",
    body: "Le QR de {product} a été scanné. Confirmez la réception.",
  },
};

const DICTIONARY: Record<string, Record<DeliveryEventType, Template>> = {
  fr: FR,
};

export function renderDeliveryMessage(
  type: DeliveryEventType,
  vars: Partial<DeliveryVars>,
  locale = "fr",
) {
  const lang = DICTIONARY[locale.slice(0, 2)] ?? FR;
  const tpl = lang[type] ?? FR[type];
  const fill = (text: string) =>
    text
      .replace(/\{(\w+)\}/g, (_, key: keyof DeliveryVars) => vars[key] ?? "")
      .replace(/\s+([.,])/g, "$1")
      .replace(/\s{2,}/g, " ")
      .trim();
  return { title: fill(tpl.title), body: fill(tpl.body) };
}

export function formatDistance(meters: number) {
  if (meters < 1000) return `${Math.max(10, Math.round(meters / 10) * 10)} m`;
  return `${(meters / 1000).toFixed(1).replace(".", ",")} km`;
}

export function formatEta(minutes: number | null | undefined) {
  if (minutes == null) return "quelques minutes";
  if (minutes < 60) return `${Math.max(1, minutes)} min`;
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

export const INCIDENT_LABEL_FR: Record<string, string> = {
  CUSTOMER_ABSENT: "client absent",
  WRONG_ADDRESS: "adresse introuvable",
  PACKAGE_DAMAGED: "colis endommagé",
  VEHICLE: "panne du véhicule",
  SAFETY: "problème de sécurité",
  REFUSED: "colis refusé",
  OTHER: "incident",
};
