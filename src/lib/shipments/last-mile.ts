/**
 * Derniers kilomètres d'un colis venu d'une autre ville : réception par le
 * partenaire de destination, livraison à domicile payée par le client, et
 * livreur affecté par le partenaire.
 *
 * Une fois le livreur affecté, la course est une livraison locale ordinaire
 * (`lib/delivery`) : mêmes étapes, même suivi GPS, même QR. Seul le versement
 * change : la société du livreur est payée dès qu'il a pris le colis.
 */
import { debitBuyerWallet } from "@/lib/checkout";
import { notifyCourierJob, notifyOrderEvent } from "@/lib/messaging/notify";
import { formatMoney, shopFxRates } from "@/lib/money";
import { notifyCourierRemoved, scheduleNotice } from "@/lib/notify/order-notices";
import { writeAudit } from "@/lib/payments/ledger";
import { addShipmentEvent, deliveryShortfall, refundFinalDelivery, type Tx } from "@/lib/shipments/money";
import { notifyShipment } from "@/lib/shipments/notices";
import { OPEN_PARTNER } from "@/lib/shipments/open-partner";
import { courierChoices, deliveryOffer } from "@/lib/shipments/partner";
import { act, lastMile, moveOrders, openOrders, reload, ShipmentError, siblingsOf, type Who } from "@/lib/shipments/service";

/** L'équipe confie le colis à un partenaire, ou le laisse au transporteur (null). */
export async function setPartner(who: Who, input: { partnerId: string | null }) {
  let previous: string | null = null;
  const result = await act(
    { ...who, action: "set_partner", replay: (shipment) => shipment.partnerId === input.partnerId },
    async ({ tx, shipment, log }) => {
      previous = shipment.partner?.companyId ?? null;
      const partner = input.partnerId
        ? await tx.destinationPartner.findFirst({
            where: { id: input.partnerId, cityId: shipment.toCityId, ...OPEN_PARTNER },
            select: { id: true, company: { select: { legalName: true } } },
          })
        : null;
      if (input.partnerId && !partner) {
        throw new ShipmentError(409, `Ce partenaire ne reçoit pas de colis à ${shipment.toCity.name}`);
      }
      await tx.shipment.update({ where: { id: shipment.id }, data: { partnerId: partner?.id ?? null } });
      await log(partner ? "PARTNER_SET" : "PARTNER_REMOVED", { note: partner?.company.legalName });
    },
  );
  scheduleNotice("partner changed", async () => {
    if (previous) await notifyShipment(who.id, "MOVED_PARTNER", result.events.at(-1)!.id, { companyId: previous });
    await notifyShipment(who.id, result.status === "ARRIVED" ? "TO_COLLECT" : "EXPECTED", result.partner?.id ?? "none");
  });
  return result;
}

/** Le partenaire a le colis en main : le client peut venir, ou se faire livrer. */
export async function partnerReceive(who: Who, input: { note: string | null }) {
  const result = await act(
    { ...who, action: "partner_receive", replay: (shipment) => shipment.status === "AT_PARTNER" },
    async ({ tx, shipment, userId, log }) => {
      const now = new Date();
      await tx.shipment.update({
        where: { id: shipment.id },
        data: { status: "AT_PARTNER", partnerReceivedAt: now, arrivedAt: shipment.arrivedAt ?? now },
      });
      if (!shipment.arrivedAt) await log("ARRIVED");
      await log("PARTNER_RECEIVED", { note: input.note });
      await moveOrders(tx, shipment, `Colis reçu à ${shipment.toCity.name} par ${shipment.partner!.company.legalName}`, userId);
    },
  );
  scheduleNotice("parcel at partner", async () => {
    await notifyShipment(who.id, "AT_PARTNER", "1");
    await notifyShipment(who.id, "AT_PARTNER_SHOP", "1");
  });
  return result;
}

/** Les colis du même achat déjà chez ce partenaire partent avec la même livraison. */
async function joinSiblings(tx: Tx, shipment: Parameters<typeof siblingsOf>[1]) {
  const siblings = (await siblingsOf(tx, shipment)).filter((row) => row.status === "AT_PARTNER");
  if (!siblings.length) return shipment;
  const ids = siblings.map((row) => row.id);
  await tx.shipment.updateMany({
    where: { OR: [{ id: { in: ids } }, { leadId: { in: ids } }], status: "AT_PARTNER" },
    data: { leadId: shipment.id },
  });
  await addShipmentEvent(tx, {
    shipmentId: shipment.id,
    type: "GROUPED",
    note: `Livraison commune avec ${siblings.map((row) => row.shop.name).join(", ")}`,
  });
  return reload(tx, shipment.id);
}

/**
 * Le client paie sa livraison à domicile, au prix qu'il a vu. La somme est
 * gardée dans la commande jusqu'à ce que le livreur prenne le colis.
 */
export async function requestDelivery(who: Who, input: { cents: number; currency: string }) {
  let paid = false;
  const result = await act(
    {
      ...who,
      action: "request_delivery",
      replay: (shipment) =>
        ["TO_DELIVER", "DELIVERING"].includes(shipment.status) &&
        openOrders(shipment).reduce((sum, order) => sum + order.shippingCents, 0) === input.cents,
    },
    async ({ tx, shipment: alone, userId, audit, log }) => {
      const offer = await deliveryOffer(lastMile(alone));
      if (!offer) throw new ShipmentError(409, "La livraison à domicile n'est plus disponible : viens chercher ton colis au point de retrait");
      if (offer.cents !== input.cents || offer.currency !== input.currency) {
        throw new ShipmentError(409, "Le prix de la livraison a changé : vérifie le nouveau montant");
      }
      const shipment = await joinSiblings(tx, alone);
      const orders = openOrders(shipment);
      // Un article dont une livraison a été versée puis rendue ne peut pas en porter une autre :
      // Kuetu Shop n'enregistre sa part qu'une fois par article.
      // Envoi groupé : la course est portée par un article dans la devise du prix annoncé.
      const order = orders.find((row) => !row.platformFees.length && row.product.currency === offer.currency);
      if (!order) {
        throw new ShipmentError(
          409,
          "La livraison de ce colis a déjà été remboursée après le passage d'un livreur : viens le chercher au point de retrait",
        );
      }
      const turn = shipment.events.filter((event) => event.type === "DELIVERY_PAID").length + 1;
      await debitBuyerWallet(tx, {
        buyerId: userId,
        currency: offer.currency,
        shopFx: shopFxRates(shipment.shop),
        totalCents: offer.cents,
        fxRef: `FX-DLV-${shipment.id.slice(-8)}-${turn}`,
        paymentRef: `DLV-PAY-${shipment.id}-${turn}`,
        metadata: { transport: "DELIVERY_PAID", shipmentId: shipment.id, deliveryOrderId: order.id, shopId: shipment.shopId },
      });
      for (const row of orders) {
        await tx.order.update({
          where: { id: row.id },
          data: {
            zoneId: offer.zoneId,
            distanceKm: offer.distanceKm,
            // Un seul colis, une seule livraison : elle est portée par un seul article.
            ...(row.id === order.id
              ? { shippingCents: { increment: offer.cents }, totalCents: { increment: offer.cents } }
              : {}),
          },
        });
      }
      await tx.shipment.update({ where: { id: shipment.id }, data: { status: "TO_DELIVER" } });
      await log("DELIVERY_PAID", { note: formatMoney(offer.cents, offer.currency) });
      await writeAudit(tx, {
        ...audit,
        action: "FINAL_DELIVERY_PAID",
        detail: { shipmentId: shipment.id, orderId: order.id, cents: offer.cents, currency: offer.currency },
      });
      paid = true;
    },
  );
  if (paid) {
    scheduleNotice("final delivery paid", () => notifyShipment(who.id, "DELIVERY_PAID", result.events.at(-1)!.id));
  }
  return result;
}

/** Nouvelle course : l'étiquette doit être rescannée. */
const LABEL_UNSCANNED = { scannedAt: null, scannedByCourierId: null, scanMethod: null };

const NO_COURIER = {
  courierId: null,
  courierAcceptedAt: null,
  courierAtStoreAt: null,
  courierPickedUpAt: null,
  courierArrivedAt: null,
  courierDistanceKm: null,
  returnedAt: null,
  returnDeclaredAt: null,
  trackingEndedAt: null,
  proximityLevel: 0,
  proximityNotifiedAt: null,
  etaPromisedAt: null,
  delayNotifiedCount: 0,
  etaMinutes: null,
  etaAt: null,
};

/**
 * Livraison annulée, colis au point de retrait : rendue en entier au client.
 * Après un trajet, elle a déjà été versée à la société du livreur : elle est
 * reprise sur son portefeuille. Le partenaire ne la rend que s'il a de quoi ;
 * l'équipe, elle, couvre ce qui manque.
 */
export async function cancelDelivery(who: Who, input: { note: string | null }) {
  let courier: { orderId: string; courierId: string } | null = null;
  let refund: Awaited<ReturnType<typeof refundFinalDelivery>> | null = null;
  const result = await act(
    { ...who, action: "cancel_delivery", replay: (shipment) => shipment.status === "AT_PARTNER" },
    async ({ tx, shipment, role, audit }) => {
      if (role === "PARTNER") {
        const short = await deliveryShortfall(tx, shipment.id);
        if (short.cents > 0) {
          throw new ShipmentError(
            409,
            `Le portefeuille de ta société ne couvre pas ce remboursement : il manque ${formatMoney(short.cents, short.currency!)}. L'équipe Kuetu Shop peut rembourser le client.`,
          );
        }
      }
      const orders = openOrders(shipment);
      const assigned = shipment.status === "DELIVERING" ? orders.find((order) => order.courierId) : null;
      if (assigned) courier = { orderId: assigned.id, courierId: assigned.courierId! };
      refund = await refundFinalDelivery(tx, { shipmentId: shipment.id, audit, actorRole: role, note: input.note });
      for (const order of orders) {
        await tx.order.update({
          where: { id: order.id },
          data: { ...NO_COURIER, status: "OUT_FOR_DELIVERY", deliveryStage: null, deliveryStageAt: new Date() },
        });
        await tx.parcelLabel.updateMany({ where: { orderId: order.id }, data: LABEL_UNSCANNED });
      }
      await tx.shipment.update({ where: { id: shipment.id }, data: { status: "AT_PARTNER" } });
    },
  );
  scheduleNotice("final delivery cancelled", async () => {
    if (!refund) return;
    const event = result.events.at(-1)!.id;
    const vars = { cents: refund.cents, currency: refund.currency ?? undefined };
    await notifyShipment(who.id, result.role === "BUYER" ? "DELIVERY_CANCELLED_PARTNER" : "DELIVERY_REFUNDED", event, vars);
    if (courier) await notifyCourierRemoved(courier.orderId, courier.courierId, "reassigned");
  });
  return result;
}

/** Le partenaire choisit un de ses livreurs ; il peut en changer tant que le colis n'est pas parti. */
export async function assignCourier(who: Who, input: { courierId: string }) {
  let previous: string | null = null;
  let first: string | null = null;
  const result = await act(
    {
      ...who,
      action: "assign_courier",
      replay: (shipment) =>
        shipment.status === "DELIVERING" &&
        openOrders(shipment).every((order) => order.courierId === input.courierId && order.deliveryStage === "ASSIGNED"),
    },
    async ({ tx, shipment, userId, log }) => {
      const orders = openOrders(shipment);
      const choice = (await courierChoices(lastMile(shipment))).find((row) => row.id === input.courierId);
      if (!choice) throw new ShipmentError(409, `Ce livreur n'est pas disponible à ${shipment.toCity.name} : choisis-en un autre`);
      if (shipment.status === "DELIVERING") previous = orders[0]!.courierId;
      const now = new Date();
      for (const order of orders) {
        await tx.order.update({
          where: { id: order.id },
          data: {
            ...NO_COURIER,
            courierId: choice.id,
            status: "ASSIGNED",
            deliveryStage: "ASSIGNED",
            deliveryStageAt: now,
            courierDistanceKm: choice.distanceKm,
            etaMinutes: choice.etaMinutes,
            etaAt: choice.etaAt,
          },
        });
        await tx.parcelLabel.updateMany({ where: { orderId: order.id }, data: LABEL_UNSCANNED });
        await tx.deliveryEvent.create({
          data: {
            orderId: order.id,
            status: "ASSIGNED",
            stage: "ASSIGNED",
            note: `${choice.name} · départ : ${shipment.partner!.company.legalName}`,
            actorUserId: userId,
          },
        });
      }
      await tx.shipment.update({ where: { id: shipment.id }, data: { status: "DELIVERING" } });
      await log("COURIER_ASSIGNED", { note: choice.name });
      first = orders[0]!.id;
    },
  );
  const orderId = first as string | null;
  if (orderId) {
    const removed = previous as string | null;
    if (removed && removed !== input.courierId) {
      scheduleNotice("courier reassigned", () => notifyCourierRemoved(orderId, removed, "reassigned"));
    }
    // Un seul colis : une seule alerte, même s'il contient plusieurs articles.
    void Promise.allSettled([notifyOrderEvent(orderId, "COURIER_ASSIGNED"), notifyCourierJob(orderId)]);
  }
  return result;
}
