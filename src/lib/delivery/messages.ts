/**
 * Modèles de notifications de livraison en français, anglais et portugais
 * (les langues de l'app). La langue vient de `User.locale` du destinataire ;
 * toute autre valeur retombe sur le français.
 */

import { normalizeUserLocale, type UserLocale } from "@/lib/user-locale";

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
  "COURIER_PARCEL_READY",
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
    body: "Bonne nouvelle ! {courier} a récupéré votre colis chez {shop}.",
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
  COURIER_PARCEL_READY: {
    title: "Colis prêt à la boutique",
    body: "{shop} a préparé {product}. Scannez l'étiquette au retrait.",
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

const EN: Record<DeliveryEventType, Template> = {
  DELIVERY_ASSIGNED: { title: "Courier assigned", body: "{courier} will deliver {product}." },
  DELIVERY_COURIER_AT_STORE: {
    title: "Courier at the shop",
    body: "{courier} is at {shop} to pick up your parcel.",
  },
  DELIVERY_PICKED_UP: {
    title: "Parcel picked up",
    body: "Good news! {courier} picked up your parcel at {shop}.",
  },
  DELIVERY_STARTED: {
    title: "Your parcel is on the way",
    body: "{courier} is on the way. Estimated arrival: ~{eta}.",
  },
  DELIVERY_NEAR_DESTINATION: {
    title: "Your courier is close",
    body: "{courier} is {distance} away. Arriving in ~{eta}.",
  },
  DELIVERY_ARRIVED: { title: "Your courier is here", body: "{courier} has arrived. Show your handover QR." },
  DELIVERY_COMPLETED: {
    title: "Parcel delivered",
    body: "Confirm you received {product} to close the order.",
  },
  DELIVERY_DELAYED: { title: "Slight delay", body: "New estimated arrival: ~{eta}. Thanks for your patience." },
  DELIVERY_FAILED: {
    title: "Delivery not completed",
    body: "{product} could not be delivered: {reason}. The shop will contact you.",
  },
  DELIVERY_CANCELLED: { title: "Delivery cancelled", body: "The delivery of {product} was cancelled." },
  DELIVERY_RETURNED: { title: "Parcel returned", body: "{product} was returned to {shop}." },
  COURIER_NEW_JOB: { title: "New delivery job", body: "{shop} · {product}" },
  COURIER_PARCEL_READY: {
    title: "Parcel ready at the shop",
    body: "{shop} has prepared {product}. Scan the label at pickup.",
  },
  ORDER_PICKUP_READY: { title: "Ready for pickup", body: "{product} is waiting for you at {shop}." },
  ORDER_PICKED_UP: { title: "Parcel collected", body: "{product} was collected at {shop}." },
  ORDER_CONFIRM_RECEIPT: {
    title: "Confirm receipt",
    body: "The QR for {product} was scanned. Confirm you received it.",
  },
};

const PT: Record<DeliveryEventType, Template> = {
  DELIVERY_ASSIGNED: { title: "Estafeta atribuído", body: "{courier} vai entregar {product}." },
  DELIVERY_COURIER_AT_STORE: {
    title: "Estafeta na loja",
    body: "{courier} está em {shop} para recolher a sua encomenda.",
  },
  DELIVERY_PICKED_UP: {
    title: "Encomenda recolhida",
    body: "Boa notícia! {courier} recolheu a sua encomenda em {shop}.",
  },
  DELIVERY_STARTED: {
    title: "A sua encomenda está a caminho",
    body: "{courier} está a caminho. Chegada prevista: ~{eta}.",
  },
  DELIVERY_NEAR_DESTINATION: {
    title: "O seu estafeta está perto",
    body: "{courier} está a {distance}. Chega dentro de ~{eta}.",
  },
  DELIVERY_ARRIVED: {
    title: "O seu estafeta chegou",
    body: "{courier} chegou. Mostre o seu QR de entrega.",
  },
  DELIVERY_COMPLETED: {
    title: "Encomenda entregue",
    body: "Confirme a receção de {product} para fechar a encomenda.",
  },
  DELIVERY_DELAYED: {
    title: "Pequeno atraso",
    body: "Nova chegada prevista: ~{eta}. Obrigado pela paciência.",
  },
  DELIVERY_FAILED: {
    title: "Entrega não concluída",
    body: "Não foi possível entregar {product}: {reason}. A loja vai contactá-lo.",
  },
  DELIVERY_CANCELLED: { title: "Entrega cancelada", body: "A entrega de {product} foi cancelada." },
  DELIVERY_RETURNED: { title: "Encomenda devolvida", body: "{product} foi devolvido a {shop}." },
  COURIER_NEW_JOB: { title: "Nova entrega", body: "{shop} · {product}" },
  COURIER_PARCEL_READY: {
    title: "Encomenda pronta na loja",
    body: "{shop} preparou {product}. Leia a etiqueta na recolha.",
  },
  ORDER_PICKUP_READY: { title: "Pronto para levantar", body: "{product} espera por si em {shop}." },
  ORDER_PICKED_UP: { title: "Encomenda levantada", body: "{product} foi levantado em {shop}." },
  ORDER_CONFIRM_RECEIPT: {
    title: "Confirmar a receção",
    body: "O QR de {product} foi lido. Confirme a receção.",
  },
};

const DICTIONARY: Record<UserLocale, Record<DeliveryEventType, Template>> = {
  fr: FR,
  en: EN,
  pt: PT,
};

export function renderDeliveryMessage(
  type: DeliveryEventType,
  vars: Partial<DeliveryVars>,
  locale = "fr",
) {
  const lang = DICTIONARY[normalizeUserLocale(locale)] ?? FR;
  const tpl = lang[type] ?? FR[type];
  const fill = (text: string) =>
    text
      .replace(/\{(\w+)\}/g, (_, key: keyof DeliveryVars) => vars[key] ?? "")
      .replace(/\s+([.,])/g, "$1")
      .replace(/\s{2,}/g, " ")
      .trim();
  return { title: fill(tpl.title), body: fill(tpl.body) };
}

export function formatDistance(meters: number, locale = "fr") {
  if (meters < 1000) return `${Math.max(10, Math.round(meters / 10) * 10)} m`;
  const km = (meters / 1000).toFixed(1);
  return `${normalizeUserLocale(locale) === "en" ? km : km.replace(".", ",")} km`;
}

const FEW_MINUTES: Record<UserLocale, string> = {
  fr: "quelques minutes",
  en: "a few minutes",
  pt: "alguns minutos",
};

export function formatEta(minutes: number | null | undefined, locale = "fr") {
  if (minutes == null) return FEW_MINUTES[normalizeUserLocale(locale)];
  if (minutes < 60) return `${Math.max(1, minutes)} min`;
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

/** « votre boutique » quand le message s'adresse au vendeur lui-même. */
export const YOUR_SHOP: Record<UserLocale, string> = {
  fr: "votre boutique",
  en: "your shop",
  pt: "a sua loja",
};

const INCIDENT_LABEL_EN: Record<string, string> = {
  MISSING_PARCEL: "missing parcel",
  CUSTOMER_ABSENT: "customer absent",
  WRONG_ADDRESS: "address not found",
  PACKAGE_DAMAGED: "damaged parcel",
  VEHICLE: "vehicle breakdown",
  SAFETY: "safety issue",
  REFUSED: "parcel refused",
  OTHER: "incident",
};

const INCIDENT_LABEL_PT: Record<string, string> = {
  MISSING_PARCEL: "encomenda em falta",
  CUSTOMER_ABSENT: "cliente ausente",
  WRONG_ADDRESS: "morada não encontrada",
  PACKAGE_DAMAGED: "encomenda danificada",
  VEHICLE: "avaria do veículo",
  SAFETY: "problema de segurança",
  REFUSED: "encomenda recusada",
  OTHER: "incidente",
};

/** Motif d'échec dans la langue du destinataire. */
export function incidentLabel(type: string | null | undefined, locale = "fr") {
  if (!type) return "";
  const lang = normalizeUserLocale(locale);
  const table = lang === "en" ? INCIDENT_LABEL_EN : lang === "pt" ? INCIDENT_LABEL_PT : INCIDENT_LABEL_FR;
  return table[type] ?? INCIDENT_LABEL_FR[type] ?? "";
}

export const INCIDENT_LABEL_FR: Record<string, string> = {
  MISSING_PARCEL: "colis manquant",
  CUSTOMER_ABSENT: "client absent",
  WRONG_ADDRESS: "adresse introuvable",
  PACKAGE_DAMAGED: "colis endommagé",
  VEHICLE: "panne du véhicule",
  SAFETY: "problème de sécurité",
  REFUSED: "colis refusé",
  OTHER: "incident",
};
