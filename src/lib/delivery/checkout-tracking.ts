/**
 * Suivi d'une commande (un paiement) pour son acheteur : chaque mission avec son
 * livreur, ses colis et son prix, puis les envois entre villes. Aucune donnée
 * des autres clients.
 */
import {
  collectAsOrders,
  MISSION_STATUS_LABEL,
  missionReference,
  missionStatus,
  type MissionStatus,
  type MissionStop,
} from "@/lib/delivery/mission";
import { VEHICLE_LABEL, type VehicleType } from "@/lib/delivery/vehicle";
import { reachablePhone } from "@/lib/phone";
import { prisma, withDbRetry } from "@/lib/prisma";
import {
  SHIPMENT_BUYER_LABEL,
  SHIPMENT_EVENTS,
  type ShipmentEventType,
  type ShipmentStatus,
} from "@/lib/shipments/rules";

const DONE = new Set(["PICKED_UP", "DELIVERED"]);
const DROPPED = new Set(["CANCELLED", "REFUNDED"]);
/** Écritures internes entre la boutique et ShipShop : pas pour le client. */
const HIDDEN_EVENTS = new Set(["REFUND_DUE"]);

const missionOrder = {
  id: true,
  status: true,
  deliveryStage: true,
  courierId: true,
  courierPickedUpAt: true,
  etaAt: true,
  product: { select: { title: true } },
  parcelLabel: { select: { groupId: true, collectedAt: true, depositedAt: true } },
} as const;

export type TrackedMission = {
  id: string;
  reference: string;
  kind: "DELIVERY" | "COLLECT";
  status: MissionStatus;
  statusLabel: string;
  feeCents: number;
  currency: string;
  refunded: boolean;
  shops: string[];
  courier: { name: string; phone: string | null; vehicle: string | null; company: string | null } | null;
  parcels: number;
  collected: number;
  delivered: number;
  /** Un colis est encore chez l'ancien livreur. */
  transferPending: boolean;
  etaAt: string | null;
  titles: string[];
  history: { courier: string; from: string; to: string | null; end: string | null }[];
};

export type TrackedShipment = {
  id: string;
  status: ShipmentStatus;
  statusLabel: string;
  shop: string;
  from: string;
  to: string;
  carrierReference: string | null;
  partner: { name: string; address: string; phone: string | null } | null;
  /** Transport entre villes accepté et payé ; null tant qu'il ne l'est pas. */
  transportCents: number | null;
  currency: string | null;
  steps: { label: string; at: string }[];
};

export async function checkoutTracking(
  buyerId: string,
  checkoutId: string,
): Promise<{ missions: TrackedMission[]; shipments: TrackedShipment[] }> {
  const [rows, shipments] = await Promise.all([
    withDbRetry(() =>
      prisma.deliveryMission.findMany({
        where: { buyerId, checkoutId },
        // Les collectes se font avant les livraisons.
        orderBy: [{ kind: "asc" }, { createdAt: "asc" }],
        select: {
          id: true,
          kind: true,
          courierId: true,
          acceptedAt: true,
          feeCents: true,
          currency: true,
          stops: true,
          refundedAt: true,
          courier: {
            select: { name: true, phone: true, vehicleType: true, company: { select: { legalName: true } } },
          },
          orders: { select: missionOrder },
          collectOrders: { select: missionOrder },
          assignments: {
            orderBy: { startedAt: "asc" },
            select: { courierName: true, startedAt: true, endedAt: true, endReason: true },
          },
        },
      }),
    ),
    withDbRetry(() =>
      prisma.shipment.findMany({
        where: { buyerId, handover: { checkoutId } },
        orderBy: { createdAt: "asc" },
        select: {
          id: true,
          status: true,
          carrierReference: true,
          shop: { select: { name: true } },
          fromCity: { select: { name: true } },
          toCity: { select: { name: true } },
          partner: { select: { address: true, phone: true, company: { select: { legalName: true } } } },
          quotes: { where: { status: "ACCEPTED" }, select: { dueCents: true, currency: true } },
          events: { orderBy: { createdAt: "asc" }, select: { type: true, createdAt: true } },
        },
      }),
    ),
  ]);

  const missions = rows.map((row): TrackedMission => {
    const collect = row.kind === "COLLECT";
    const orders = collect ? row.collectOrders : row.orders;
    const active = orders.filter((order) => !DROPPED.has(order.status));
    const progress = collect ? collectAsOrders(orders) : orders;
    const status = missionStatus(row, progress);
    const closed = status === "COMPLETED" || status === "CANCELLED";
    // Un colis peut porter plusieurs articles.
    const parcels = new Map<string, typeof active>();
    for (const order of active) {
      const key = order.parcelLabel?.groupId ?? order.id;
      parcels.set(key, [...(parcels.get(key) ?? []), order]);
    }
    const count = (test: (order: (typeof active)[number]) => boolean) =>
      [...parcels.values()].filter((list) => list.every(test)).length;
    const picked = (order: (typeof active)[number]) =>
      collect ? Boolean(order.parcelLabel?.collectedAt) : Boolean(order.courierPickedUpAt) || DONE.has(order.status);
    const arrived = (order: (typeof active)[number]) =>
      collect ? Boolean(order.parcelLabel?.depositedAt) : DONE.has(order.status);
    const etas = collect ? [] : active.filter((order) => !DONE.has(order.status) && order.etaAt).map((order) => order.etaAt!.getTime());
    return {
      id: row.id,
      reference: missionReference(row.id),
      kind: collect ? "COLLECT" : "DELIVERY",
      status,
      statusLabel: MISSION_STATUS_LABEL[status],
      feeCents: row.feeCents,
      currency: row.currency,
      refunded: Boolean(row.refundedAt),
      shops: (row.stops as MissionStop[]).map((stop) => stop.name),
      courier: row.courier
        ? {
            name: row.courier.name,
            phone: closed ? null : reachablePhone(row.courier.phone),
            vehicle: row.courier.vehicleType ? VEHICLE_LABEL[row.courier.vehicleType as VehicleType] ?? null : null,
            company: row.courier.company?.legalName ?? null,
          }
        : null,
      parcels: parcels.size,
      collected: count(picked),
      delivered: count(arrived),
      transferPending:
        !collect && active.some((order) => order.courierPickedUpAt && !DONE.has(order.status) && order.courierId !== row.courierId),
      etaAt: etas.length ? new Date(Math.max(...etas)).toISOString() : null,
      titles: active.map((order) => order.product.title),
      history: row.assignments.map((turn) => ({
        courier: turn.courierName,
        from: turn.startedAt.toISOString(),
        to: turn.endedAt?.toISOString() ?? null,
        end: turn.endReason,
      })),
    };
  });

  return {
    missions,
    shipments: shipments.map((row) => ({
      id: row.id,
      status: row.status,
      statusLabel: SHIPMENT_BUYER_LABEL[row.status],
      shop: row.shop.name,
      from: row.fromCity.name,
      to: row.toCity.name,
      carrierReference: row.carrierReference,
      partner: row.partner
        ? { name: row.partner.company.legalName, address: row.partner.address, phone: reachablePhone(row.partner.phone) }
        : null,
      transportCents: row.quotes.length ? row.quotes.reduce((sum, quote) => sum + quote.dueCents, 0) : null,
      currency: row.quotes[0]?.currency ?? null,
      steps: row.events
        .filter((event) => event.type in SHIPMENT_EVENTS && !HIDDEN_EVENTS.has(event.type))
        .map((event) => ({ label: SHIPMENT_EVENTS[event.type as ShipmentEventType], at: event.createdAt.toISOString() })),
    })),
  };
}
