/** Ce que fait le livreur d'un partenaire, reporté dans l'historique du colis. */
import { releaseShippingToCourier } from "@/lib/checkout";
import { addShipmentEvent, inGroup, mirrorGroup, type Tx } from "@/lib/shipments/money";
import { courierFacts, type ShipmentEventType } from "@/lib/shipments/rules";

const COURIER_EVENT = {
  pickup: "COURIER_PICKED_UP",
  start: "OUT_FOR_DELIVERY",
  scan: "DELIVERED",
  fail: "DELIVERY_FAILED",
  return: "BACK_AT_PARTNER",
} satisfies Record<string, ShipmentEventType>;

/**
 * Étape franchie par le livreur, à appeler dans la même transaction, après la
 * mise à jour de la commande ; l'expédition doit être verrouillée. Un colis de
 * plusieurs articles compte une seule fois. Colis entièrement rapporté : il
 * faut de nouveau affecter un livreur.
 */
export async function recordCourierStep(
  tx: Tx,
  input: { shipmentId: string; action: string; actorUserId: string; note?: string | null },
) {
  const { shipmentId, action, actorUserId } = input;
  if (!(action in COURIER_EVENT)) return;
  const add = (type: ShipmentEventType, note?: string | null) =>
    addShipmentEvent(tx, { shipmentId, type, actorUserId, actorRole: "COURIER", note });
  const events = await tx.shipmentEvent.findMany({
    where: { shipmentId },
    orderBy: { createdAt: "asc" },
    select: { type: true },
  });
  const turn = events.slice(events.map((event) => event.type).lastIndexOf("COURIER_ASSIGNED") + 1);
  const seen = (type: ShipmentEventType) => turn.some((event) => event.type === type);
  const type = COURIER_EVENT[action as keyof typeof COURIER_EVENT];
  if (action === "start" && !seen("COURIER_PICKED_UP")) await add("COURIER_PICKED_UP");
  if (!seen(type)) await add(type, input.note);
  if (action === "pickup" || action === "start") await payDelivery(tx, shipmentId);
  if (action !== "return") return mirrorGroup(tx, shipmentId);
  const orders = await tx.order.findMany({
    where: { handover: { shipment: inGroup(shipmentId) }, status: { notIn: ["CANCELLED", "REFUNDED"] } },
    select: { courierId: true, courierPickedUpAt: true, deliveryStage: true, pickupReceipt: { select: { scannedAt: true } } },
  });
  if (!courierFacts(orders).parcelOut) {
    await tx.shipment.update({ where: { id: shipmentId }, data: { status: "TO_DELIVER" } });
  }
  await mirrorGroup(tx, shipmentId);
}

/**
 * Le livreur a le colis : la livraison à domicile est versée à sa société, moins
 * la part Kuetu Shop. Une seule fois par commande, même s'il le rapporte puis
 * repart, ou si un autre livreur de la société le reprend.
 */
async function payDelivery(tx: Tx, shipmentId: string) {
  const orders = await tx.order.findMany({
    where: {
      handover: { shipment: inGroup(shipmentId) },
      status: { notIn: ["CANCELLED", "REFUNDED"] },
      shippingCents: { gt: 0 },
    },
    select: { id: true },
  });
  for (const order of orders) await releaseShippingToCourier(tx, order.id);
}
