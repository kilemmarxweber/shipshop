/** Notifications des expéditions entre villes (fr / en / pt). Ne lèvent jamais. */
import { formatMoney } from "@/lib/money";
import { enqueueNotificationSafe } from "@/lib/notify/engine";
import { prisma, withDbRetry } from "@/lib/prisma";
import type { TransportMode } from "@/lib/transport/rules";
import { normalizeUserLocale, type UserLocale } from "@/lib/user-locale";

type Text = { title: string; body: string };
type Key =
  | "QUOTED"
  | "ACCEPTED"
  | "DECLINED"
  | "HANDED_OVER"
  | "ARRIVED"
  | "DELAYED"
  | "PROBLEM"
  | "REFUNDED"
  | "REFUND_DUE_BUYER"
  | "REFUND_DUE_SHOP"
  | "ARRIVED_WAIT"
  | "AT_PARTNER"
  | "DELIVERY_REFUNDED"
  | "AT_PARTNER_SHOP"
  | "DELAYED_SHOP"
  | "PROBLEM_SHOP"
  | "EXPECTED"
  | "TO_COLLECT"
  | "DELIVERY_PAID"
  | "DELIVERY_CANCELLED_PARTNER"
  | "COLLECTED"
  | "DELAYED_PARTNER"
  | "PROBLEM_PARTNER"
  | "CANCELLED_PARTNER"
  | "MOVED_PARTNER"
  | "CODE_CHECKED"
  | "ISSUE_SHOP"
  | "ISSUE_PARTNER"
  | "FREE_RUN_SHOP"
  | "FREE_RUN_SHOP_TEAM"
  | "FREE_RUN_PARTNER";

const TO_SHOP: ReadonlySet<Key> = new Set([
  "ACCEPTED",
  "DECLINED",
  "REFUND_DUE_SHOP",
  "AT_PARTNER_SHOP",
  "DELAYED_SHOP",
  "PROBLEM_SHOP",
  "ISSUE_SHOP",
  "FREE_RUN_SHOP",
  "FREE_RUN_SHOP_TEAM",
]);
/** Responsables du partenaire de destination. */
const TO_PARTNER: ReadonlySet<Key> = new Set([
  "EXPECTED",
  "TO_COLLECT",
  "DELIVERY_PAID",
  "DELIVERY_CANCELLED_PARTNER",
  "COLLECTED",
  "DELAYED_PARTNER",
  "PROBLEM_PARTNER",
  "CANCELLED_PARTNER",
  "MOVED_PARTNER",
  "ISSUE_PARTNER",
  "FREE_RUN_PARTNER",
]);

const TEXTS: Record<UserLocale, Record<Key, Text>> = {
  fr: {
    QUOTED: {
      title: "Prix du transport à accepter",
      body: "{product} : {money} pour l'envoi à {city} par {mode}. Acceptez pour que le Business expédie.",
    },
    ACCEPTED: {
      title: "Transport payé",
      body: "{money} sont sur votre portefeuille : payez le transporteur et remettez-lui {product}.",
    },
    DECLINED: {
      title: "Prix du transport refusé",
      body: "{product} : le client a refusé {money}. Proposez un autre prix ou annulez.",
    },
    HANDED_OVER: { title: "Colis expédié", body: "{product} est parti vers {city} par {mode}." },
    ARRIVED: {
      title: "Colis arrivé à {city}",
      body: "Récupérez {product}, puis confirmez la réception.",
    },
    DELAYED: { title: "Votre colis a du retard", body: "{product} : {note}" },
    PROBLEM: { title: "Problème sur votre colis", body: "{product} : {note}" },
    REFUNDED: { title: "Transport remboursé", body: "{product} : {money} sont sur votre portefeuille." },
    REFUND_DUE_BUYER: {
      title: "Remboursement du transport en attente",
      body: "{product} : le Business doit d'abord rendre {money}. Vous serez remboursé automatiquement.",
    },
    REFUND_DUE_SHOP: {
      title: "Transport à rembourser",
      body: "{product} : il faut {money} sur votre portefeuille pour rembourser le client.",
    },
    ARRIVED_WAIT: {
      title: "Colis arrivé à {city}",
      body: "{partner} va recevoir {product}. Vous serez prévenu dès qu'il est prêt.",
    },
    AT_PARTNER: {
      title: "Votre colis est prêt",
      body: "Retirez {product} chez {partner}, {address}, avec votre code Kuetu Shop, ou faites-vous livrer.",
    },
    DELIVERY_REFUNDED: {
      title: "Livraison remboursée",
      body: "{product} : {money} sont sur votre portefeuille. Retirez-le chez {partner}, {address}.",
    },
    AT_PARTNER_SHOP: {
      title: "Colis bien arrivé à {city}",
      body: "{partner} a reçu {product} et le remettra au client.",
    },
    DELAYED_SHOP: {
      title: "Retard signalé par le partenaire",
      body: "{product} vers {city} : {note}",
    },
    PROBLEM_SHOP: {
      title: "Problème signalé par le partenaire",
      body: "{product} vers {city} : {note}",
    },
    EXPECTED: {
      title: "Colis attendu à {city}",
      body: "{product}, de {shop}, est en route par {mode}{reference}.",
    },
    TO_COLLECT: {
      title: "Colis arrivé à {city}",
      body: "Récupérez {product} auprès du transporteur{reference}, puis confirmez la réception.",
    },
    DELIVERY_PAID: {
      title: "Colis à livrer",
      body: "{product} : le client a payé la livraison à domicile. Choisissez un livreur.",
    },
    DELIVERY_CANCELLED_PARTNER: {
      title: "Livraison annulée par le client",
      body: "{product} : le client viendra le chercher chez vous.",
    },
    COLLECTED: {
      title: "Colis reçu par le client",
      body: "Le client confirme avoir reçu {product}.",
    },
    DELAYED_PARTNER: {
      title: "Colis en retard",
      body: "{product}, attendu à {city} : {note}",
    },
    PROBLEM_PARTNER: {
      title: "Problème sur un colis",
      body: "{product}, pour {city} : {note}",
    },
    CANCELLED_PARTNER: {
      title: "Envoi annulé",
      body: "{product} : ne remettez pas ce colis, la commande est annulée.",
    },
    MOVED_PARTNER: {
      title: "Colis confié à un autre",
      body: "{product}, pour {city}, n'est plus à recevoir chez vous.",
    },
    CODE_CHECKED: {
      title: "Votre code a été vérifié",
      body: "{product} : ouvrez le colis, puis confirmez la réception ou signalez un problème.",
    },
    ISSUE_SHOP: {
      title: "Problème signalé au retrait",
      body: "{product} à {city}. {note}. Vérifiez que le colis est resté chez le partenaire avant d'annuler.",
    },
    ISSUE_PARTNER: {
      title: "Le client signale un problème",
      body: "{product} : gardez le colis. {note}",
    },
    FREE_RUN_SHOP: {
      title: "Colis à renvoyer, sans transport à payer",
      body: "{product} : préparez-le de nouveau pour {city}. Le client ne paie rien ; {partner} refait la course à ses frais.",
    },
    FREE_RUN_SHOP_TEAM: {
      title: "Colis à renvoyer, sans transport à payer",
      body: "{product} : préparez-le de nouveau pour {city}. Le client ne paie rien ; voyez le départ avec l'équipe Kuetu Shop.",
    },
    FREE_RUN_PARTNER: {
      title: "Course à refaire sans frais",
      body: "{product}, de {shop}, repart vers {city} sans transport à facturer. Convenez du départ avec le Business.",
    },
  },
  en: {
    QUOTED: {
      title: "Shipping price to accept",
      body: "{product}: {money} to send it to {city} by {mode}. Accept so the shop can ship it.",
    },
    ACCEPTED: {
      title: "Shipping paid",
      body: "{money} is in your wallet: pay the carrier and hand over {product}.",
    },
    DECLINED: {
      title: "Shipping price declined",
      body: "{product}: the customer declined {money}. Offer another price or cancel.",
    },
    HANDED_OVER: { title: "Parcel shipped", body: "{product} has left for {city} by {mode}." },
    ARRIVED: { title: "Parcel arrived in {city}", body: "Collect {product}, then confirm you received it." },
    DELAYED: { title: "Your parcel is delayed", body: "{product}: {note}" },
    PROBLEM: { title: "Problem with your parcel", body: "{product}: {note}" },
    REFUNDED: { title: "Shipping refunded", body: "{product}: {money} is in your wallet." },
    REFUND_DUE_BUYER: {
      title: "Shipping refund pending",
      body: "{product}: the shop must first return {money}. You will be refunded automatically.",
    },
    REFUND_DUE_SHOP: {
      title: "Shipping to refund",
      body: "{product}: you need {money} in your wallet to refund the customer.",
    },
    ARRIVED_WAIT: {
      title: "Parcel arrived in {city}",
      body: "{partner} will receive {product}. We will tell you when it is ready.",
    },
    AT_PARTNER: {
      title: "Your parcel is ready",
      body: "Collect {product} at {partner}, {address}, with your Kuetu Shop code, or have it delivered.",
    },
    DELIVERY_REFUNDED: {
      title: "Delivery refunded",
      body: "{product}: {money} is in your wallet. Collect it at {partner}, {address}.",
    },
    AT_PARTNER_SHOP: {
      title: "Parcel safely in {city}",
      body: "{partner} has received {product} and will hand it to the customer.",
    },
    DELAYED_SHOP: {
      title: "Delay reported by the partner",
      body: "{product} to {city}: {note}",
    },
    PROBLEM_SHOP: {
      title: "Problem reported by the partner",
      body: "{product} to {city}: {note}",
    },
    EXPECTED: {
      title: "Parcel expected in {city}",
      body: "{product}, from {shop}, is on its way by {mode}{reference}.",
    },
    TO_COLLECT: {
      title: "Parcel arrived in {city}",
      body: "Collect {product} from the carrier{reference}, then confirm you have it.",
    },
    DELIVERY_PAID: {
      title: "Parcel to deliver",
      body: "{product}: the customer paid for home delivery. Choose a courier.",
    },
    DELIVERY_CANCELLED_PARTNER: {
      title: "Delivery cancelled by the customer",
      body: "{product}: the customer will collect it from you.",
    },
    COLLECTED: {
      title: "Parcel received by the customer",
      body: "The customer confirms they received {product}.",
    },
    DELAYED_PARTNER: {
      title: "Parcel delayed",
      body: "{product}, expected in {city}: {note}",
    },
    PROBLEM_PARTNER: {
      title: "Problem with a parcel",
      body: "{product}, for {city}: {note}",
    },
    CANCELLED_PARTNER: {
      title: "Shipment cancelled",
      body: "{product}: do not hand over this parcel, the order is cancelled.",
    },
    MOVED_PARTNER: {
      title: "Parcel given to another partner",
      body: "{product}, for {city}, is no longer yours to receive.",
    },
    CODE_CHECKED: {
      title: "Your code was checked",
      body: "{product}: open the parcel, then confirm you have it or report a problem.",
    },
    ISSUE_SHOP: {
      title: "Problem reported at pickup",
      body: "{product} in {city}. {note}. Check that the parcel stayed with the partner before cancelling.",
    },
    ISSUE_PARTNER: {
      title: "The customer reports a problem",
      body: "{product}: keep the parcel. {note}",
    },
    FREE_RUN_SHOP: {
      title: "Parcel to send again, no shipping to charge",
      body: "{product}: prepare it again for {city}. The customer pays nothing; {partner} carries it again at its own cost.",
    },
    FREE_RUN_SHOP_TEAM: {
      title: "Parcel to send again, no shipping to charge",
      body: "{product}: prepare it again for {city}. The customer pays nothing; arrange the departure with the Kuetu Shop team.",
    },
    FREE_RUN_PARTNER: {
      title: "Trip to redo free of charge",
      body: "{product}, from {shop}, leaves again for {city} with no shipping to bill. Arrange the departure with the shop.",
    },
  },
  pt: {
    QUOTED: {
      title: "Preço do transporte a aceitar",
      body: "{product}: {money} para o envio para {city} por {mode}. Aceite para a loja enviar.",
    },
    ACCEPTED: {
      title: "Transporte pago",
      body: "{money} estão na sua carteira: pague ao transportador e entregue-lhe {product}.",
    },
    DECLINED: {
      title: "Preço do transporte recusado",
      body: "{product}: o cliente recusou {money}. Proponha outro preço ou cancele.",
    },
    HANDED_OVER: { title: "Volume enviado", body: "{product} partiu para {city} por {mode}." },
    ARRIVED: { title: "Volume chegou a {city}", body: "Levante {product} e confirme a receção." },
    DELAYED: { title: "O seu volume está atrasado", body: "{product}: {note}" },
    PROBLEM: { title: "Problema com o seu volume", body: "{product}: {note}" },
    REFUNDED: { title: "Transporte reembolsado", body: "{product}: {money} estão na sua carteira." },
    REFUND_DUE_BUYER: {
      title: "Reembolso do transporte pendente",
      body: "{product}: a loja tem primeiro de devolver {money}. Será reembolsado automaticamente.",
    },
    REFUND_DUE_SHOP: {
      title: "Transporte a reembolsar",
      body: "{product}: precisa de {money} na sua carteira para reembolsar o cliente.",
    },
    ARRIVED_WAIT: {
      title: "Volume chegou a {city}",
      body: "{partner} vai receber {product}. Avisamos quando estiver pronto.",
    },
    AT_PARTNER: {
      title: "O seu volume está pronto",
      body: "Levante {product} em {partner}, {address}, com o seu código Kuetu Shop, ou peça a entrega.",
    },
    DELIVERY_REFUNDED: {
      title: "Entrega reembolsada",
      body: "{product}: {money} estão na sua carteira. Levante-o em {partner}, {address}.",
    },
    AT_PARTNER_SHOP: {
      title: "Volume chegou bem a {city}",
      body: "{partner} recebeu {product} e vai entregá-lo ao cliente.",
    },
    DELAYED_SHOP: {
      title: "Atraso comunicado pelo parceiro",
      body: "{product} para {city}: {note}",
    },
    PROBLEM_SHOP: {
      title: "Problema comunicado pelo parceiro",
      body: "{product} para {city}: {note}",
    },
    EXPECTED: {
      title: "Volume esperado em {city}",
      body: "{product}, de {shop}, está a caminho por {mode}{reference}.",
    },
    TO_COLLECT: {
      title: "Volume chegou a {city}",
      body: "Levante {product} no transportador{reference} e confirme a receção.",
    },
    DELIVERY_PAID: {
      title: "Volume a entregar",
      body: "{product}: o cliente pagou a entrega em casa. Escolha um estafeta.",
    },
    DELIVERY_CANCELLED_PARTNER: {
      title: "Entrega cancelada pelo cliente",
      body: "{product}: o cliente vai levantá-lo consigo.",
    },
    COLLECTED: {
      title: "Volume recebido pelo cliente",
      body: "O cliente confirma que recebeu {product}.",
    },
    DELAYED_PARTNER: {
      title: "Volume atrasado",
      body: "{product}, esperado em {city}: {note}",
    },
    PROBLEM_PARTNER: {
      title: "Problema com um volume",
      body: "{product}, para {city}: {note}",
    },
    CANCELLED_PARTNER: {
      title: "Envio cancelado",
      body: "{product}: não entregue este volume, a encomenda foi cancelada.",
    },
    MOVED_PARTNER: {
      title: "Volume entregue a outro parceiro",
      body: "{product}, para {city}, já não é para receber aí.",
    },
    CODE_CHECKED: {
      title: "O seu código foi verificado",
      body: "{product}: abra o volume e confirme a receção ou comunique um problema.",
    },
    ISSUE_SHOP: {
      title: "Problema comunicado no levantamento",
      body: "{product} em {city}. {note}. Confirme que o volume ficou com o parceiro antes de anular.",
    },
    ISSUE_PARTNER: {
      title: "O cliente comunica um problema",
      body: "{product}: guarde o volume. {note}",
    },
    FREE_RUN_SHOP: {
      title: "Volume a reenviar, sem transporte a pagar",
      body: "{product}: prepare-o de novo para {city}. O cliente não paga nada; {partner} refaz o transporte à sua custa.",
    },
    FREE_RUN_SHOP_TEAM: {
      title: "Volume a reenviar, sem transporte a pagar",
      body: "{product}: prepare-o de novo para {city}. O cliente não paga nada; combine a partida com a equipa Kuetu Shop.",
    },
    FREE_RUN_PARTNER: {
      title: "Transporte a refazer sem custos",
      body: "{product}, de {shop}, volta a partir para {city} sem transporte a faturar. Combine a partida com a loja.",
    },
  },
};

const MODES: Record<UserLocale, Record<TransportMode, string>> = {
  fr: { BUS: "bus", VEHICLE: "véhicule", MOTO: "moto", PLANE: "avion" },
  en: { BUS: "bus", VEHICLE: "vehicle", MOTO: "motorbike", PLANE: "plane" },
  pt: { BUS: "autocarro", VEHICLE: "veículo", MOTO: "mota", PLANE: "avião" },
};

type Vars = {
  cents?: number;
  currency?: string;
  mode?: TransportMode;
  note?: string | null;
  /** Ancien partenaire, quand le colis vient de lui être retiré. */
  companyId?: string;
};

type Recipient = { userId: string; locale: string | null | undefined };

async function partnerMembers(companyId: string | undefined): Promise<Recipient[]> {
  if (!companyId) return [];
  const members = await withDbRetry(() =>
    prisma.courierCompanyMember.findMany({ where: { companyId }, select: { userId: true, user: { select: { locale: true } } } }),
  );
  return members.map(({ userId, user }) => ({ userId, locale: user.locale }));
}

/** `dedupe` : identifiant du devis ou de l'événement, une seule notification par personne et par envoi. */
export async function notifyShipment(shipmentId: string, key: Key, dedupe: string, vars: Vars = {}) {
  const shipment = await withDbRetry(() =>
    prisma.shipment.findUnique({
      where: { id: shipmentId },
      select: {
        buyerId: true,
        preferredMode: true,
        carrierReference: true,
        partner: { select: { companyId: true, address: true, company: { select: { legalName: true } } } },
        buyer: { select: { locale: true } },
        toCity: { select: { name: true } },
        shop: { select: { name: true, ownerUserId: true, owner: { select: { locale: true } } } },
        handover: {
          select: { orders: { orderBy: { createdAt: "asc" }, select: { id: true, product: { select: { title: true } } } } },
        },
      },
    }),
  );
  const orders = shipment?.handover.orders ?? [];
  const order = orders[0];
  if (!shipment || !order) return;
  const { shop, partner } = shipment;
  const forPartner = TO_PARTNER.has(key);
  const recipients: Recipient[] = forPartner
    ? await partnerMembers(vars.companyId ?? partner?.companyId)
    : TO_SHOP.has(key)
      ? shop.ownerUserId
        ? [{ userId: shop.ownerUserId, locale: shop.owner?.locale }]
        : []
      : [{ userId: shipment.buyerId, locale: shipment.buyer.locale }];
  for (const recipient of recipients) {
    const locale = normalizeUserLocale(recipient.locale);
    const values: Record<string, string> = {
      product: order.product.title + (orders.length > 1 ? ` +${orders.length - 1}` : ""),
      city: shipment.toCity.name,
      shop: shop.name,
      partner: partner?.company.legalName ?? "",
      address: partner?.address ?? "",
      reference: shipment.carrierReference ? ` (${shipment.carrierReference})` : "",
      money: vars.cents == null ? "" : formatMoney(vars.cents, vars.currency),
      mode: MODES[locale][vars.mode ?? shipment.preferredMode],
      note: vars.note?.trim() ?? "",
    };
    const fill = (text: string) => text.replace(/\{(\w+)\}/g, (_, name: string) => values[name] ?? "");
    await enqueueNotificationSafe({
      userId: recipient.userId,
      eventType: `SHIPMENT_${key}`,
      category: forPartner ? "delivery" : "orders",
      priority: "high",
      title: fill(TEXTS[locale][key].title),
      body: fill(TEXTS[locale][key].body),
      href: forPartner
        ? `/partner/shipment?id=${shipmentId}`
        : TO_SHOP.has(key)
          ? `/shops/shipments?id=${shipmentId}`
          : `/orders/${order.id}`,
      data: { orderId: order.id, shipmentId },
      dedupeKey: `shipment:${shipmentId}:${key}:${dedupe}${forPartner ? `:${recipient.userId}` : ""}`,
      groupKey: `shipment-${shipmentId}`,
    });
  }
}

/** Remboursement du transport : fait, ou en attente de l'argent de la boutique. */
export async function notifyTransportRefund(quoteId: string) {
  const quote = await withDbRetry(() => prisma.shipmentQuote.findUnique({ where: { id: quoteId } }));
  if (!quote) return;
  const vars = { cents: quote.dueCents, currency: quote.currency };
  if (quote.status === "REFUNDED") await notifyShipment(quote.shipmentId, "REFUNDED", quote.id, vars);
  if (quote.status !== "REFUND_DUE") return;
  await notifyShipment(quote.shipmentId, "REFUND_DUE_BUYER", quote.id, vars);
  await notifyShipment(quote.shipmentId, "REFUND_DUE_SHOP", quote.id, vars);
}
