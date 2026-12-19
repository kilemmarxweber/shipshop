/**
 * Textes (fr / en / pt) des notifications de commande qui n'existaient pas :
 * acheteur (confirmation, annulation), vendeur (vente payée, annulation),
 * livreur (course retirée), partenaire de livraison (suivi des colis).
 * Fonctions pures, testées sans base.
 */
import type { CancelReasonCode } from "@/lib/order-cancel";
import type { UserLocale } from "@/lib/user-locale";

export const ORDER_NOTICES = [
  "BUYER_ORDER_PAID",
  "BUYER_ORDERS_PAID",
  "BUYER_ORDER_CANCELLED",
  "SELLER_SALE_PAID",
  "SELLER_ORDER_CANCELLED",
  "COURIER_JOB_CANCELLED",
  "COURIER_JOB_REASSIGNED",
  "SHOP_DELIVERY_INCIDENT",
  "PARTNER_NEW_PARCEL",
  "PARTNER_PICKED_UP",
  "PARTNER_IN_TRANSIT",
  "PARTNER_DELIVERED",
  "PARTNER_RETURNED",
  "PARTNER_FAILED",
  "PARTNER_INCIDENT",
  "PARTNER_JOB_CANCELLED",
] as const;

export type OrderNotice = (typeof ORDER_NOTICES)[number];

export type OrderNoticeVars = {
  product?: string;
  shop?: string;
  courier?: string;
  reason?: string;
  count?: number;
};

type Template = { title: string; body: string };

const TEXTS: Record<UserLocale, Record<OrderNotice, Template>> = {
  fr: {
    BUYER_ORDER_PAID: {
      title: "Commande confirmée",
      body: "{product} chez {shop} : paiement reçu.",
    },
    BUYER_ORDERS_PAID: {
      title: "Commandes confirmées",
      body: "{count} commandes : paiement reçu.",
    },
    BUYER_ORDER_CANCELLED: {
      title: "Commande annulée",
      body: "{shop} a annulé {product} : {reason}. Vous êtes remboursé sur votre portefeuille.",
    },
    SELLER_SALE_PAID: {
      title: "Vente payée",
      body: "Le client a confirmé la réception de {product}. La vente est réglée.",
    },
    SELLER_ORDER_CANCELLED: {
      title: "Commande annulée par le client",
      body: "{product} : le client a demandé le remboursement.",
    },
    COURIER_JOB_CANCELLED: {
      title: "Course annulée",
      body: "{shop} · {product} : la commande est annulée, ne livrez pas ce colis.",
    },
    COURIER_JOB_REASSIGNED: {
      title: "Course réattribuée",
      body: "{shop} · {product} : la course est confiée à un autre livreur.",
    },
    SHOP_DELIVERY_INCIDENT: {
      title: "Incident de livraison",
      body: "{courier} signale un problème sur {product} : {reason}.",
    },
    PARTNER_NEW_PARCEL: {
      title: "Nouveau colis confié",
      body: "{courier} doit livrer {product} de {shop}.",
    },
    PARTNER_PICKED_UP: { title: "Colis récupéré", body: "{courier} a pris {product} chez {shop}." },
    PARTNER_IN_TRANSIT: { title: "Colis en route", body: "{courier} livre {product}." },
    PARTNER_DELIVERED: { title: "Colis livré", body: "{courier} a remis {product}." },
    PARTNER_RETURNED: { title: "Colis retourné", body: "{courier} a rendu {product} à {shop}." },
    PARTNER_FAILED: {
      title: "Livraison non aboutie",
      body: "{courier} n'a pas pu livrer {product} : {reason}.",
    },
    PARTNER_INCIDENT: {
      title: "Incident signalé",
      body: "{courier} signale un problème sur {product} : {reason}.",
    },
    PARTNER_JOB_CANCELLED: {
      title: "Course annulée",
      body: "{product} de {shop} n'est plus à livrer par {courier}.",
    },
  },
  en: {
    BUYER_ORDER_PAID: { title: "Order confirmed", body: "{product} at {shop}: payment received." },
    BUYER_ORDERS_PAID: { title: "Orders confirmed", body: "{count} orders: payment received." },
    BUYER_ORDER_CANCELLED: {
      title: "Order cancelled",
      body: "{shop} cancelled {product}: {reason}. You have been refunded to your wallet.",
    },
    SELLER_SALE_PAID: {
      title: "Sale paid",
      body: "The customer confirmed receiving {product}. The sale is settled.",
    },
    SELLER_ORDER_CANCELLED: {
      title: "Order cancelled by the customer",
      body: "{product}: the customer asked for a refund.",
    },
    COURIER_JOB_CANCELLED: {
      title: "Delivery cancelled",
      body: "{shop} · {product}: the order is cancelled, do not deliver this parcel.",
    },
    COURIER_JOB_REASSIGNED: {
      title: "Delivery reassigned",
      body: "{shop} · {product}: another courier is taking this delivery.",
    },
    SHOP_DELIVERY_INCIDENT: {
      title: "Delivery incident",
      body: "{courier} reports a problem with {product}: {reason}.",
    },
    PARTNER_NEW_PARCEL: {
      title: "New parcel assigned",
      body: "{courier} has to deliver {product} from {shop}.",
    },
    PARTNER_PICKED_UP: { title: "Parcel picked up", body: "{courier} collected {product} at {shop}." },
    PARTNER_IN_TRANSIT: { title: "Parcel on the way", body: "{courier} is delivering {product}." },
    PARTNER_DELIVERED: { title: "Parcel delivered", body: "{courier} handed over {product}." },
    PARTNER_RETURNED: { title: "Parcel returned", body: "{courier} returned {product} to {shop}." },
    PARTNER_FAILED: {
      title: "Delivery not completed",
      body: "{courier} could not deliver {product}: {reason}.",
    },
    PARTNER_INCIDENT: {
      title: "Incident reported",
      body: "{courier} reports a problem with {product}: {reason}.",
    },
    PARTNER_JOB_CANCELLED: {
      title: "Delivery cancelled",
      body: "{product} from {shop} is no longer to be delivered by {courier}.",
    },
  },
  pt: {
    BUYER_ORDER_PAID: {
      title: "Encomenda confirmada",
      body: "{product} na {shop}: pagamento recebido.",
    },
    BUYER_ORDERS_PAID: {
      title: "Encomendas confirmadas",
      body: "{count} encomendas: pagamento recebido.",
    },
    BUYER_ORDER_CANCELLED: {
      title: "Encomenda cancelada",
      body: "{shop} cancelou {product}: {reason}. Foi reembolsado na sua carteira.",
    },
    SELLER_SALE_PAID: {
      title: "Venda paga",
      body: "O cliente confirmou a receção de {product}. A venda está liquidada.",
    },
    SELLER_ORDER_CANCELLED: {
      title: "Encomenda cancelada pelo cliente",
      body: "{product}: o cliente pediu o reembolso.",
    },
    COURIER_JOB_CANCELLED: {
      title: "Entrega cancelada",
      body: "{shop} · {product}: a encomenda foi cancelada, não entregue este volume.",
    },
    COURIER_JOB_REASSIGNED: {
      title: "Entrega reatribuída",
      body: "{shop} · {product}: outro estafeta fica com esta entrega.",
    },
    SHOP_DELIVERY_INCIDENT: {
      title: "Incidente de entrega",
      body: "{courier} comunica um problema com {product}: {reason}.",
    },
    PARTNER_NEW_PARCEL: {
      title: "Novo volume atribuído",
      body: "{courier} deve entregar {product} de {shop}.",
    },
    PARTNER_PICKED_UP: { title: "Volume recolhido", body: "{courier} recolheu {product} em {shop}." },
    PARTNER_IN_TRANSIT: { title: "Volume a caminho", body: "{courier} está a entregar {product}." },
    PARTNER_DELIVERED: { title: "Volume entregue", body: "{courier} entregou {product}." },
    PARTNER_RETURNED: { title: "Volume devolvido", body: "{courier} devolveu {product} a {shop}." },
    PARTNER_FAILED: {
      title: "Entrega não concluída",
      body: "{courier} não conseguiu entregar {product}: {reason}.",
    },
    PARTNER_INCIDENT: {
      title: "Incidente comunicado",
      body: "{courier} comunica um problema com {product}: {reason}.",
    },
    PARTNER_JOB_CANCELLED: {
      title: "Entrega cancelada",
      body: "{product} de {shop} já não é entregue por {courier}.",
    },
  },
};

/** Motif d'annulation du vendeur (codes de lib/order-cancel.ts). */
const CANCEL_LABELS: Record<UserLocale, Record<CancelReasonCode, string>> = {
  fr: {
    OUT_OF_STOCK: "stock épuisé",
    DEFECTIVE: "produit défectueux",
    DAMAGED: "produit endommagé",
    UNAVAILABLE: "produit indisponible",
    LOGISTICS: "problème de livraison",
    OTHER: "autre motif",
  },
  en: {
    OUT_OF_STOCK: "out of stock",
    DEFECTIVE: "defective product",
    DAMAGED: "damaged product",
    UNAVAILABLE: "product unavailable",
    LOGISTICS: "delivery problem",
    OTHER: "other reason",
  },
  pt: {
    OUT_OF_STOCK: "sem stock",
    DEFECTIVE: "produto com defeito",
    DAMAGED: "produto danificado",
    UNAVAILABLE: "produto indisponível",
    LOGISTICS: "problema de entrega",
    OTHER: "outro motivo",
  },
};

export function cancelReasonLabel(code: CancelReasonCode, locale: UserLocale) {
  return CANCEL_LABELS[locale][code];
}

export function renderOrderNotice(
  key: OrderNotice,
  vars: OrderNoticeVars,
  locale: UserLocale,
): Template {
  const fill = (text: string) =>
    text.replace(/\{(\w+)\}/g, (_, name: string) =>
      String(vars[name as keyof OrderNoticeVars] ?? "").trim(),
    );
  const template = TEXTS[locale][key];
  return { title: fill(template.title), body: fill(template.body) };
}
