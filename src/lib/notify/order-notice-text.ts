/**
 * Textes (fr / en / pt) des notifications de commande qui n'existaient pas :
 * acheteur (confirmation, annulation), vendeur (vente payée, annulation),
 * livreur (course retirée), partenaire de livraison (suivi des colis), et
 * tous les rôles pour un colis perdu, rapporté ou passé à un autre livreur.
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
  // Colis perdu ou abîmé
  "BUYER_LOSS_DECLARED",
  "SHOP_LOSS_DECLARED",
  "BUYER_LOSS_REPLACED",
  "BUYER_LOSS_REFUNDED",
  "BUYER_LOSS_REFUNDED_ITEM",
  "SELLER_LOSS_SETTLED",
  "BUYER_PARCEL_INCIDENT",
  "PLATFORM_PARCEL_INCIDENT",
  // Retour à la boutique
  "SHOP_RETURN_REQUESTED",
  "PARTNER_RETURN_REQUESTED",
  "BUYER_RETURN_AUTHORIZED",
  "COURIER_RETURN_AUTHORIZED",
  "PARTNER_RETURN_AUTHORIZED",
  "COURIER_RETURN_CONFIRMED",
  // Article déjà remis, rendu par le client
  "BUYER_ITEM_RETURN_AUTHORIZED",
  "BUYER_ITEM_RETURN_RECEIVED",
  "SHOP_ITEM_RETURN_AUTHORIZED",
  // Trajets payés par le client après un signalement
  "BUYER_RUN_OFFERED",
  "SHOP_RUN_BACK_PAID",
  "SHOP_RUN_AGAIN_PAID",
  "BUYER_RUN_ON_THE_WAY",
  "SHOP_RUN_DELIVERED",
  "SHOP_RUN_CANCELLED",
  "BUYER_RUN_CANCELLED",
  "COURIER_RUN_NEW",
  // Changement de livreur
  "COURIER_TRANSFER_IN",
  "COURIER_TRANSFER_OUT",
  "SHOP_COURIER_CHANGED",
  "SHOP_COURIER_ARRIVED",
  // Demandes d'annulation décidées par Kwetu Shop
  "PLATFORM_CANCEL_REQUEST",
  "CANCEL_REQUEST_ACCEPTED",
  "CANCEL_REQUEST_REJECTED",
  "COURIER_CANCEL_RETURN",
] as const;

export type OrderNotice = (typeof ORDER_NOTICES)[number];

export type OrderNoticeVars = {
  product?: string;
  shop?: string;
  courier?: string;
  reason?: string;
  count?: number;
  /** Prix de la course, prêt à lire, ou vide. */
  amount?: string;
  from?: string;
  to?: string;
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
    BUYER_LOSS_DECLARED: {
      title: "Problème sur votre colis",
      body: "{product} a été déclaré {reason} par la société de livraison. Vous n'avez rien à payer de plus : un nouvel article est envoyé, ou vous êtes remboursé.",
    },
    SHOP_LOSS_DECLARED: {
      title: "Colis perdu ou abîmé",
      body: "{product} a été déclaré {reason} par la société de livraison. La vente vous sera réglée à la clôture du dossier.",
    },
    BUYER_LOSS_REPLACED: {
      title: "Votre article est renvoyé",
      body: "{product} a été {reason} en route. Un nouvel article part, sans rien à payer.",
    },
    BUYER_LOSS_REFUNDED: {
      title: "Commande remboursée",
      body: "{product} a été {reason} en route et n'est plus disponible. Vous êtes remboursé en entier.",
    },
    BUYER_LOSS_REFUNDED_ITEM: {
      title: "Article remboursé",
      body: "{product} a été {reason} en route et n'est plus disponible. L'article vous est remboursé ; le transport déjà effectué ne l'est pas.",
    },
    SELLER_LOSS_SETTLED: {
      title: "Vente réglée",
      body: "{product} a été {reason} pendant la livraison. La vente vous est quand même payée.",
    },
    BUYER_PARCEL_INCIDENT: {
      title: "Problème sur votre colis",
      body: "{courier} signale un problème sur {product} : {reason}. La société de livraison et Kwetu Shop sont prévenues.",
    },
    PLATFORM_PARCEL_INCIDENT: {
      title: "Incident sur un colis",
      body: "{shop} · {product} : {reason}, signalé par {courier}.",
    },
    SHOP_RETURN_REQUESTED: {
      title: "Retour à autoriser",
      body: "{courier} demande à rapporter {product}. Autorisez le retour, puis confirmez quand vous avez le colis.",
    },
    PARTNER_RETURN_REQUESTED: {
      title: "Retour demandé",
      body: "{courier} demande à rapporter {product} à {shop}.",
    },
    BUYER_RETURN_AUTHORIZED: {
      title: "Colis en retour",
      body: "{product} repart chez {shop}. Vous serez prévenu quand la boutique l'aura reçu.",
    },
    COURIER_RETURN_AUTHORIZED: {
      title: "Retour autorisé",
      body: "Rapportez {product} à {shop}. Vous restez responsable du colis jusqu'à sa confirmation.",
    },
    PARTNER_RETURN_AUTHORIZED: {
      title: "Retour autorisé",
      body: "{courier} rapporte {product} à {shop}.",
    },
    COURIER_RETURN_CONFIRMED: {
      title: "Retour confirmé",
      body: "{shop} a reçu {product}. Vous n'êtes plus responsable de ce colis.",
    },
    COURIER_TRANSFER_IN: {
      title: "Colis à reprendre",
      body: "{courier} doit vous remettre {product}. Scannez l'étiquette quand vous l'avez en main.",
    },
    COURIER_TRANSFER_OUT: {
      title: "Colis à remettre",
      body: "Remettez {product} à {courier}. Vous en restez responsable jusqu'à son scan.",
    },
    SHOP_COURIER_CHANGED: {
      title: "Livreur remplacé",
      body: "{courier} vient maintenant chercher {product}.",
    },
    SHOP_COURIER_ARRIVED: {
      title: "Livreur à la boutique",
      body: "{courier} est arrivé pour {product}. Faites-lui scanner l'étiquette du colis.",
    },
    BUYER_ITEM_RETURN_AUTHORIZED: {
      title: "Retour accepté",
      body: "Rapportez {product} à {shop}, dans son état d'origine, ou faites venir un livreur à vos frais. La boutique confirmera l'avoir reçu.",
    },
    BUYER_ITEM_RETURN_RECEIVED: {
      title: "Article rendu",
      body: "{shop} a bien reçu {product}. La suite de votre signalement arrive dans vos messages.",
    },
    SHOP_ITEM_RETURN_AUTHORIZED: {
      title: "Retour accepté par Kwetu Shop",
      body: "Le client va rapporter {product}. Confirmez dans la conversation quand vous l'avez en main.",
    },
    BUYER_RUN_OFFERED: {
      title: "Votre article est prêt",
      body: "{shop} peut vous livrer {product} à nouveau. Course à votre charge{amount} : payez-la dans la commande, ou passez le prendre.",
    },
    SHOP_RUN_BACK_PAID: {
      title: "Un livreur vous rapporte un article",
      body: "Le client a payé la course de {courier} pour {product}. Confirmez dans la conversation quand vous l'avez en main.",
    },
    SHOP_RUN_AGAIN_PAID: {
      title: "Course payée : préparez l'article",
      body: "{courier} vient chercher {product} pour le client. Montrez-lui le code affiché dans la conversation.",
    },
    BUYER_RUN_ON_THE_WAY: {
      title: "Votre article arrive",
      body: "{courier} a pris {product} à {shop}. Montrez-lui le code de votre commande à l'arrivée.",
    },
    SHOP_RUN_DELIVERED: {
      title: "Article remis au client",
      body: "{courier} a remis {product} au client. Vous pouvez clore le signalement.",
    },
    SHOP_RUN_CANCELLED: {
      title: "Course annulée",
      body: "La course du livreur pour {product} est annulée.",
    },
    BUYER_RUN_CANCELLED: {
      title: "Course annulée",
      body: "La course pour {product} est annulée : son prix est revenu sur votre portefeuille.",
    },
    COURIER_RUN_NEW: {
      title: "Nouvelle course",
      body: "{product} : à prendre chez {from}, à remettre chez {to}.",
    },
    PLATFORM_CANCEL_REQUEST: {
      title: "Demande d'annulation",
      body: "{shop} · {product} : {reason}",
    },
    CANCEL_REQUEST_ACCEPTED: {
      title: "Annulation acceptée",
      body: "Votre demande pour {product} est acceptée.",
    },
    CANCEL_REQUEST_REJECTED: {
      title: "Annulation refusée",
      body: "Votre demande pour {product} est refusée : {reason}",
    },
    COURIER_CANCEL_RETURN: {
      title: "Course annulée",
      body: "Ne remettez pas {product} : rapportez-le à {shop}.",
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
    BUYER_LOSS_DECLARED: {
      title: "Problem with your parcel",
      body: "{product} was reported {reason} by the delivery company. You have nothing more to pay: a new item is sent, or you are refunded.",
    },
    SHOP_LOSS_DECLARED: {
      title: "Parcel lost or damaged",
      body: "{product} was reported {reason} by the delivery company. You will be paid for the sale when the case is closed.",
    },
    BUYER_LOSS_REPLACED: {
      title: "Your item is being sent again",
      body: "{product} was {reason} on the way. A new item is on its way, with nothing to pay.",
    },
    BUYER_LOSS_REFUNDED: {
      title: "Order refunded",
      body: "{product} was {reason} on the way and is no longer available. You have been refunded in full.",
    },
    BUYER_LOSS_REFUNDED_ITEM: {
      title: "Item refunded",
      body: "{product} was {reason} on the way and is no longer available. The item is refunded; the shipping already done is not.",
    },
    SELLER_LOSS_SETTLED: {
      title: "Sale settled",
      body: "{product} was {reason} during delivery. You are still paid for the sale.",
    },
    BUYER_PARCEL_INCIDENT: {
      title: "Problem with your parcel",
      body: "{courier} reports a problem with {product}: {reason}. The delivery company and Kwetu Shop have been told.",
    },
    PLATFORM_PARCEL_INCIDENT: {
      title: "Parcel incident",
      body: "{shop} · {product}: {reason}, reported by {courier}.",
    },
    SHOP_RETURN_REQUESTED: {
      title: "Return to authorise",
      body: "{courier} asks to bring {product} back. Authorise the return, then confirm when you have the parcel.",
    },
    PARTNER_RETURN_REQUESTED: {
      title: "Return requested",
      body: "{courier} asks to bring {product} back to {shop}.",
    },
    BUYER_RETURN_AUTHORIZED: {
      title: "Parcel going back",
      body: "{product} is going back to {shop}. We will tell you when the shop has it.",
    },
    COURIER_RETURN_AUTHORIZED: {
      title: "Return authorised",
      body: "Bring {product} back to {shop}. You stay responsible for the parcel until they confirm.",
    },
    PARTNER_RETURN_AUTHORIZED: {
      title: "Return authorised",
      body: "{courier} is bringing {product} back to {shop}.",
    },
    COURIER_RETURN_CONFIRMED: {
      title: "Return confirmed",
      body: "{shop} has received {product}. You are no longer responsible for this parcel.",
    },
    COURIER_TRANSFER_IN: {
      title: "Parcel to take over",
      body: "{courier} has to hand you {product}. Scan the label once you have it.",
    },
    COURIER_TRANSFER_OUT: {
      title: "Parcel to hand over",
      body: "Hand {product} to {courier}. You stay responsible until they scan it.",
    },
    SHOP_COURIER_CHANGED: {
      title: "Courier replaced",
      body: "{courier} is now coming to collect {product}.",
    },
    SHOP_COURIER_ARRIVED: {
      title: "Courier at the shop",
      body: "{courier} is here for {product}. Have them scan the parcel label.",
    },
    BUYER_ITEM_RETURN_AUTHORIZED: {
      title: "Return accepted",
      body: "Bring {product} back to {shop}, in its original condition, or send a courier at your expense. The shop will confirm it has it.",
    },
    BUYER_ITEM_RETURN_RECEIVED: {
      title: "Item returned",
      body: "{shop} has received {product}. The answer to your report will arrive in your messages.",
    },
    SHOP_ITEM_RETURN_AUTHORIZED: {
      title: "Return accepted by Kwetu Shop",
      body: "The customer will bring {product} back. Confirm in the conversation when you have it.",
    },
    BUYER_RUN_OFFERED: {
      title: "Your item is ready",
      body: "{shop} can deliver {product} to you again. The trip is at your expense{amount}: pay for it in the order, or pick the item up.",
    },
    SHOP_RUN_BACK_PAID: {
      title: "A courier is bringing an item back",
      body: "The customer paid for {courier} to bring {product}. Confirm in the conversation when you have it.",
    },
    SHOP_RUN_AGAIN_PAID: {
      title: "Trip paid: get the item ready",
      body: "{courier} is coming to collect {product} for the customer. Show the code displayed in the conversation.",
    },
    BUYER_RUN_ON_THE_WAY: {
      title: "Your item is on its way",
      body: "{courier} collected {product} at {shop}. Show the code in your order on arrival.",
    },
    SHOP_RUN_DELIVERED: {
      title: "Item handed to the customer",
      body: "{courier} handed {product} to the customer. You can close the report.",
    },
    SHOP_RUN_CANCELLED: { title: "Trip cancelled", body: "The courier trip for {product} is cancelled." },
    BUYER_RUN_CANCELLED: {
      title: "Trip cancelled",
      body: "The trip for {product} is cancelled: its price is back in your wallet.",
    },
    COURIER_RUN_NEW: { title: "New delivery job", body: "{product}: collect from {from}, hand over to {to}." },
    PLATFORM_CANCEL_REQUEST: {
      title: "Cancellation request",
      body: "{shop} · {product}: {reason}",
    },
    CANCEL_REQUEST_ACCEPTED: {
      title: "Cancellation accepted",
      body: "Your request for {product} is accepted.",
    },
    CANCEL_REQUEST_REJECTED: {
      title: "Cancellation refused",
      body: "Your request for {product} is refused: {reason}",
    },
    COURIER_CANCEL_RETURN: {
      title: "Delivery cancelled",
      body: "Do not hand over {product}: take it back to {shop}.",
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
    BUYER_LOSS_DECLARED: {
      title: "Problema com a sua encomenda",
      body: "{product} foi declarado {reason} pela empresa de entregas. Não tem mais nada a pagar: um novo artigo é enviado ou é reembolsado.",
    },
    SHOP_LOSS_DECLARED: {
      title: "Volume perdido ou danificado",
      body: "{product} foi declarado {reason} pela empresa de entregas. A venda será paga quando o processo fechar.",
    },
    BUYER_LOSS_REPLACED: {
      title: "O seu artigo é reenviado",
      body: "{product} foi {reason} no caminho. Um novo artigo segue, sem nada a pagar.",
    },
    BUYER_LOSS_REFUNDED: {
      title: "Encomenda reembolsada",
      body: "{product} foi {reason} no caminho e já não está disponível. Foi reembolsado na totalidade.",
    },
    BUYER_LOSS_REFUNDED_ITEM: {
      title: "Artigo reembolsado",
      body: "{product} foi {reason} no caminho e já não está disponível. O artigo é reembolsado; o transporte já feito não.",
    },
    SELLER_LOSS_SETTLED: {
      title: "Venda liquidada",
      body: "{product} foi {reason} durante a entrega. A venda é paga na mesma.",
    },
    BUYER_PARCEL_INCIDENT: {
      title: "Problema com a sua encomenda",
      body: "{courier} comunica um problema com {product}: {reason}. A empresa de entregas e a Kwetu Shop foram avisadas.",
    },
    PLATFORM_PARCEL_INCIDENT: {
      title: "Incidente num volume",
      body: "{shop} · {product}: {reason}, comunicado por {courier}.",
    },
    SHOP_RETURN_REQUESTED: {
      title: "Devolução a autorizar",
      body: "{courier} pede para devolver {product}. Autorize a devolução e confirme quando tiver o volume.",
    },
    PARTNER_RETURN_REQUESTED: {
      title: "Devolução pedida",
      body: "{courier} pede para devolver {product} a {shop}.",
    },
    BUYER_RETURN_AUTHORIZED: {
      title: "Encomenda em devolução",
      body: "{product} volta para {shop}. Avisamos quando a loja a receber.",
    },
    COURIER_RETURN_AUTHORIZED: {
      title: "Devolução autorizada",
      body: "Leve {product} de volta a {shop}. Continua responsável pelo volume até à confirmação.",
    },
    PARTNER_RETURN_AUTHORIZED: {
      title: "Devolução autorizada",
      body: "{courier} leva {product} de volta a {shop}.",
    },
    COURIER_RETURN_CONFIRMED: {
      title: "Devolução confirmada",
      body: "{shop} recebeu {product}. Já não é responsável por este volume.",
    },
    COURIER_TRANSFER_IN: {
      title: "Volume a receber",
      body: "{courier} deve entregar-lhe {product}. Leia a etiqueta quando o tiver na mão.",
    },
    COURIER_TRANSFER_OUT: {
      title: "Volume a passar",
      body: "Entregue {product} a {courier}. Continua responsável até à leitura da etiqueta.",
    },
    SHOP_COURIER_CHANGED: {
      title: "Estafeta substituído",
      body: "{courier} vem agora recolher {product}.",
    },
    SHOP_COURIER_ARRIVED: {
      title: "Estafeta na loja",
      body: "{courier} chegou para {product}. Peça-lhe para ler a etiqueta do volume.",
    },
    BUYER_ITEM_RETURN_AUTHORIZED: {
      title: "Devolução aceite",
      body: "Leve {product} de volta a {shop}, no estado original, ou chame um estafeta por sua conta. A loja vai confirmar a receção.",
    },
    BUYER_ITEM_RETURN_RECEIVED: {
      title: "Artigo devolvido",
      body: "{shop} recebeu {product}. A resposta ao seu pedido chega nas suas mensagens.",
    },
    SHOP_ITEM_RETURN_AUTHORIZED: {
      title: "Devolução aceite pela Kwetu Shop",
      body: "O cliente vai devolver {product}. Confirme na conversa quando o tiver em mãos.",
    },
    BUYER_RUN_OFFERED: {
      title: "O seu artigo está pronto",
      body: "{shop} pode entregar-lhe {product} de novo. A viagem é por sua conta{amount}: pague-a na encomenda, ou venha buscá-lo.",
    },
    SHOP_RUN_BACK_PAID: {
      title: "Um estafeta traz um artigo de volta",
      body: "O cliente pagou a viagem de {courier} para {product}. Confirme na conversa quando o tiver em mãos.",
    },
    SHOP_RUN_AGAIN_PAID: {
      title: "Viagem paga: prepare o artigo",
      body: "{courier} vem buscar {product} para o cliente. Mostre-lhe o código indicado na conversa.",
    },
    BUYER_RUN_ON_THE_WAY: {
      title: "O seu artigo está a caminho",
      body: "{courier} recolheu {product} em {shop}. Mostre-lhe o código da sua encomenda à chegada.",
    },
    SHOP_RUN_DELIVERED: {
      title: "Artigo entregue ao cliente",
      body: "{courier} entregou {product} ao cliente. Pode fechar a reclamação.",
    },
    SHOP_RUN_CANCELLED: { title: "Viagem cancelada", body: "A viagem do estafeta para {product} foi cancelada." },
    BUYER_RUN_CANCELLED: {
      title: "Viagem cancelada",
      body: "A viagem para {product} foi cancelada: o preço voltou à sua carteira.",
    },
    COURIER_RUN_NEW: { title: "Nova entrega", body: "{product}: recolher em {from}, entregar em {to}." },
    PLATFORM_CANCEL_REQUEST: {
      title: "Pedido de cancelamento",
      body: "{shop} · {product}: {reason}",
    },
    CANCEL_REQUEST_ACCEPTED: {
      title: "Cancelamento aceite",
      body: "O seu pedido para {product} foi aceite.",
    },
    CANCEL_REQUEST_REJECTED: {
      title: "Cancelamento recusado",
      body: "O seu pedido para {product} foi recusado: {reason}",
    },
    COURIER_CANCEL_RETURN: {
      title: "Entrega cancelada",
      body: "Não entregue {product}: leve-o de volta a {shop}.",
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

/** Colis déclaré par la société de livraison (LossClaim.type). */
const LOSS_LABELS: Record<UserLocale, Record<string, string>> = {
  fr: { LOST: "perdu", DAMAGED: "abîmé" },
  en: { LOST: "lost", DAMAGED: "damaged" },
  pt: { LOST: "perdido", DAMAGED: "danificado" },
};

export function lossLabel(type: string, locale: UserLocale) {
  return LOSS_LABELS[locale][type] ?? LOSS_LABELS[locale].LOST!;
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
