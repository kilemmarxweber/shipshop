/**
 * Missions de livraison : une course = un livreur, un frais, un ou plusieurs
 * arrêts. Le statut se lit sur les commandes et les colis (aucune double saisie).
 * Les commandes d'une mission pas encore retirées suivent son livreur ; un
 * colis déjà retiré ne change de mains que par un nouveau scan (transfert).
 */
import { createHash } from "node:crypto";
import type { Prisma } from "@/generated/prisma/client";
import { DeliveryError } from "./error";

type Tx = Prisma.TransactionClient;

export type MissionStop = { shopId: string; name: string; lat: number; lng: number };

const ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";

/** `MIS-XXXX-XXXX`, toujours la même pour une mission. */
export function missionReference(id: string) {
  const hash = createHash("sha256").update(id).digest();
  let body = "";
  for (let i = 0; i < 8; i += 1) body += ALPHABET[hash[i]! % ALPHABET.length];
  return `MIS-${body.slice(0, 4)}-${body.slice(4)}`;
}

export const MISSION_STATUS_LABEL = {
  WAITING: "En attente d'un livreur",
  ASSIGNED: "Livreur affecté",
  ACCEPTED: "Acceptée par le livreur",
  COLLECTING: "Collecte en cours",
  IN_TRANSIT: "En route",
  COMPLETED: "Terminée",
  INCIDENT: "Incident",
  CANCELLED: "Annulée",
} as const;

export type MissionStatus = keyof typeof MISSION_STATUS_LABEL;

const DONE = new Set(["PICKED_UP", "DELIVERED"]);
export const CLOSED_ORDER_STATUSES = ["CANCELLED", "REFUNDED"] as const;
const isClosed = (status: string) => (CLOSED_ORDER_STATUSES as readonly string[]).includes(status);

/** Une collecte se lit sur les scans du colis : pris en boutique, puis déposé. */
export function collectAsOrders(
  orders: { status: string; deliveryStage: string | null; parcelLabel: { collectedAt: Date | null; depositedAt: Date | null } | null }[],
) {
  return orders.map((order) => ({
    status: order.parcelLabel?.depositedAt && !isClosed(order.status) ? "DELIVERED" : order.status,
    deliveryStage: order.deliveryStage,
    courierPickedUpAt: order.parcelLabel?.collectedAt ?? null,
  }));
}

export function missionStatus(
  mission: { courierId: string | null; acceptedAt: Date | null },
  orders: { status: string; courierPickedUpAt: Date | null; deliveryStage: string | null }[],
): MissionStatus {
  const active = orders.filter((order) => !isClosed(order.status));
  if (active.length === 0) return "CANCELLED";
  if (active.every((order) => DONE.has(order.status))) return "COMPLETED";
  const failed = (order: (typeof active)[number]) =>
    order.status === "FAILED" || order.deliveryStage === "DELIVERY_FAILED" || order.deliveryStage === "RETURNED";
  if (active.some(failed)) return "INCIDENT";
  if (!mission.courierId) return "WAITING";
  const picked = active.filter((order) => order.courierPickedUpAt || DONE.has(order.status)).length;
  if (picked === active.length) return "IN_TRANSIT";
  if (picked > 0) return "COLLECTING";
  return mission.acceptedAt ? "ACCEPTED" : "ASSIGNED";
}

type CourierRef = { id: string; name: string };

/** Clôt l'affectation en cours et ouvre la suivante. */
export async function setMissionCourier(
  tx: Tx,
  missionId: string,
  courier: CourierRef | null,
  reason: "REASSIGNED" | "REFUSED" | "TRANSFERRED",
  actorUserId: string | null,
  /** Motif saisi par la personne qui change le livreur. */
  note?: string,
) {
  await tx.missionAssignment.updateMany({
    where: { missionId, endedAt: null },
    data: { endedAt: new Date(), endReason: reason },
  });
  if (courier) {
    await tx.missionAssignment.create({
      data: { missionId, courierId: courier.id, courierName: courier.name, actorUserId, reason: note },
    });
  }
  await tx.deliveryMission.update({
    where: { id: missionId },
    data: { courierId: courier?.id ?? null, acceptedAt: null },
  });
}

/** Crée la mission à sa première commande, puis y ajoute les suivantes et leur frais. */
export async function attachOrderToMission(
  tx: Tx,
  input: {
    orderId: string;
    mission: {
      id: string;
      cityId: string | null;
      stops: MissionStop[];
      distanceKm: number | null;
      etaMinutes: number | null;
    };
    buyerId: string;
    courier: CourierRef | null;
    feeCents: number;
    currency: string;
  },
) {
  const { orderId, mission, buyerId, courier, feeCents, currency } = input;
  const exists = await tx.deliveryMission.findUnique({ where: { id: mission.id }, select: { id: true } });
  if (exists) {
    await tx.deliveryMission.update({ where: { id: mission.id }, data: { feeCents: { increment: feeCents } } });
  } else {
    await tx.deliveryMission.create({
      data: {
        id: mission.id,
        buyerId,
        courierId: courier?.id ?? null,
        cityId: mission.cityId,
        stops: mission.stops,
        distanceKm: mission.distanceKm,
        etaMinutes: mission.etaMinutes,
        feeCents,
        currency,
        ...(courier ? { assignments: { create: { courierId: courier.id, courierName: courier.name } } } : {}),
      },
    });
  }
  await tx.order.update({ where: { id: orderId }, data: { missionId: mission.id } });
}

const missionOrder = {
  id: true,
  shopId: true,
  status: true,
  courierId: true,
  courierPickedUpAt: true,
  shippingCents: true,
} satisfies Prisma.OrderSelect;

const movable = (order: { status: string; courierPickedUpAt: Date | null }) =>
  !order.courierPickedUpAt && ["PAID", "ASSIGNED", "FULFILLING"].includes(order.status);

/** Remet des commandes à un nouveau livreur, pas encore en route vers la boutique. */
export async function handOrdersTo(
  tx: Tx,
  orders: { id: string; status: string }[],
  courier: CourierRef,
  eta: { courierDistanceKm?: number; etaMinutes?: number; etaAt?: Date },
  note: string,
  actorUserId: string | null,
) {
  for (const order of orders) {
    const status = order.status === "FULFILLING" ? ("FULFILLING" as const) : ("ASSIGNED" as const);
    const handed = await tx.order.updateMany({
      // Colis scanné au même instant par le premier livreur : rien ne bouge.
      where: { id: order.id, courierPickedUpAt: null },
      data: {
        courierId: courier.id,
        status,
        deliveryStage: "ASSIGNED",
        deliveryStageAt: new Date(),
        courierAcceptedAt: null,
        courierAtStoreAt: null,
        ...eta,
      },
    });
    if (handed.count !== 1) {
      throw new DeliveryError("Le livreur vient de récupérer un colis : actualisez, puis demandez un transfert", 409);
    }
    await tx.deliveryEvent.create({ data: { orderId: order.id, status, note, actorUserId } });
  }
}

/** Sort les articles d'une boutique vers leur propre mission. */
async function separateShop(tx: Tx, missionId: string, shopId: string, courier: CourierRef | null, actorUserId: string | null) {
  const mission = await tx.deliveryMission.findUniqueOrThrow({
    where: { id: missionId },
    include: { orders: { select: missionOrder } },
  });
  const moved = mission.orders.filter((order) => order.shopId === shopId && movable(order));
  if (moved.length === 0) return null;
  const stops = mission.stops as MissionStop[];
  const fee = moved.reduce((sum, order) => sum + order.shippingCents, 0);
  const next = await tx.deliveryMission.create({
    data: {
      checkoutId: mission.checkoutId,
      buyerId: mission.buyerId,
      courierId: courier?.id ?? null,
      cityId: mission.cityId,
      stops: stops.filter((stop) => stop.shopId === shopId),
      feeCents: fee,
      currency: mission.currency,
      ...(courier
        ? { assignments: { create: { courierId: courier.id, courierName: courier.name, actorUserId } } }
        : {}),
    },
  });
  await tx.order.updateMany({ where: { id: { in: moved.map((order) => order.id) } }, data: { missionId: next.id } });
  await tx.deliveryMission.update({
    where: { id: missionId },
    data: {
      stops: mission.orders.some((order) => order.shopId === shopId && !movable(order))
        ? stops
        : stops.filter((stop) => stop.shopId !== shopId),
      feeCents: { decrement: fee },
    },
  });
  return { missionId: next.id, orders: moved };
}

/**
 * Appelé après le changement de livreur d'une commande (`order` : son état
 * d'avant). Les autres commandes de la mission suivent. Un livreur de boutique
 * ne fait que sa boutique : ses articles sortent alors de la mission. Renvoie
 * les autres commandes déplacées.
 */
export async function followCourierChange(
  tx: Tx,
  order: { id: string; shopId: string; missionId: string | null; courierId: string | null },
  courier: { id: string; name: string; shopId: string | null; companyId: string | null },
  eta: { courierDistanceKm?: number; etaMinutes?: number; etaAt?: Date },
  actorUserId: string | null,
) {
  if (!order.missionId || courier.id === order.courierId) return [];
  const mission = await tx.deliveryMission.findUnique({
    where: { id: order.missionId },
    include: { orders: { select: missionOrder } },
  });
  if (!mission) return [];
  const others = mission.orders.filter((row) => row.id !== order.id && !isClosed(row.status));
  const ownOnly = Boolean(courier.shopId && !courier.companyId);
  if (ownOnly && others.some((row) => row.shopId !== courier.shopId)) {
    const split = await separateShop(tx, mission.id, order.shopId, courier, actorUserId);
    const siblings = (split?.orders ?? []).filter((row) => row.id !== order.id && row.courierId === order.courierId);
    await handOrdersTo(tx, siblings, courier, eta, `Course reprise par ${courier.name}`, actorUserId);
    return siblings.map((row) => row.id);
  }
  const moved = others.filter((row) => row.courierId === order.courierId && movable(row));
  await handOrdersTo(tx, moved, courier, eta, `Mission reprise par ${courier.name}`, actorUserId);
  if (mission.courierId !== courier.id) {
    await setMissionCourier(tx, mission.id, courier, "REASSIGNED", actorUserId);
  }
  return moved.map((row) => row.id);
}

/** L'équipe confie une boutique à un autre livreur que le reste de la mission. */
export async function splitMission(
  tx: Tx,
  input: { missionId: string; shopId: string; courier: CourierRef; actorUserId: string; reason?: string },
) {
  const split = await separateShop(tx, input.missionId, input.shopId, input.courier, input.actorUserId);
  if (!split) return null;
  if (input.reason) {
    await tx.missionAssignment.updateMany({
      where: { missionId: split.missionId, endedAt: null },
      data: { reason: input.reason, actorUserId: input.actorUserId },
    });
  }
  await handOrdersTo(tx, split.orders, input.courier, {}, `Mission séparée : ${input.courier.name}${input.reason ? ` · motif : ${input.reason}` : ""}`, input.actorUserId);
  return split;
}

/** L'équipe regroupe deux missions du même client : le livreur de `into` fait tout. */
export async function mergeMissions(tx: Tx, input: { intoId: string; fromId: string; actorUserId: string }) {
  const [into, from] = await Promise.all(
    [input.intoId, input.fromId].map((id) =>
      tx.deliveryMission.findUniqueOrThrow({
        where: { id },
        include: { orders: { select: missionOrder }, courier: { select: { id: true, name: true } } },
      }),
    ),
  );
  if (into!.id === from!.id) throw new Error("Choisissez deux missions différentes");
  if (into!.kind !== "DELIVERY" || from!.kind !== "DELIVERY") throw new Error("Seules deux livraisons se regroupent");
  if (into!.buyerId !== from!.buyerId || into!.checkoutId !== from!.checkoutId) {
    throw new Error("Ces missions ne sont pas de la même commande");
  }
  if (!into!.courier) throw new Error("La mission à garder n'a pas de livreur");
  const moved = from!.orders.filter((order) => !isClosed(order.status));
  if (moved.some((order) => !movable(order))) throw new Error("Un colis est déjà parti : utilisez le transfert");
  await handOrdersTo(tx, moved, into!.courier, {}, `Missions regroupées : ${into!.courier.name}`, input.actorUserId);
  await tx.order.updateMany({ where: { missionId: from!.id }, data: { missionId: into!.id } });
  const stops = [...(into!.stops as MissionStop[])];
  for (const stop of from!.stops as MissionStop[]) {
    if (!stops.some((row) => row.shopId === stop.shopId)) stops.push(stop);
  }
  await tx.deliveryMission.update({
    where: { id: into!.id },
    data: { stops, feeCents: { increment: from!.feeCents } },
  });
  await setMissionCourier(tx, from!.id, null, "REASSIGNED", input.actorUserId);
  await tx.deliveryMission.update({ where: { id: from!.id }, data: { feeCents: 0, stops: [] } });
  return moved.map((order) => order.id);
}
