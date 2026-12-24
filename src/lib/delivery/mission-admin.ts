/**
 * Affectation manuelle des missions : équipe ShipShop (tout), ou société de
 * livraison (ses missions, entre ses livreurs).
 */
import { collectAsOrders, MISSION_STATUS_LABEL, missionReference, missionStatus, splitMission, mergeMissions, type MissionStop } from "@/lib/delivery/mission";
import { transferMission } from "@/lib/delivery/mission-actions";
import { DeliveryError } from "@/lib/delivery/service";
import { checkoutReference } from "@/lib/checkout-record";
import { notifyCourierJob } from "@/lib/messaging/notify";
import { prisma, withDbRetry } from "@/lib/prisma";
import { dissolveCollect } from "@/lib/shipments/money";

const OPEN_ORDERS = ["PAID", "ASSIGNED", "FULFILLING", "OUT_FOR_DELIVERY", "AWAITING_CONFIRM", "FAILED"] as const;

export async function listMissions(input: { companyId?: string }) {
  const rows = await withDbRetry(() =>
    prisma.deliveryMission.findMany({
      where: {
        ...(input.companyId ? { courier: { companyId: input.companyId } } : {}),
        OR: [
          { kind: "DELIVERY", orders: { some: { status: { in: [...OPEN_ORDERS] } } } },
          { kind: "COLLECT", releasedAt: null, refundedAt: null },
        ],
      },
      orderBy: { createdAt: "desc" },
      take: 100,
      include: {
        courier: { select: { id: true, name: true, phone: true } },
        assignments: { orderBy: { startedAt: "asc" } },
        orders: { include: { product: { select: { title: true } } } },
        collectOrders: { include: { product: { select: { title: true } }, parcelLabel: { select: { collectedAt: true, depositedAt: true } } } },
      },
    }),
  );
  const cityIds = [...new Set(rows.flatMap((row) => row.cityId ?? []))];
  const couriers = await withDbRetry(() =>
    prisma.courier.findMany({
      where: {
        archivedAt: null,
        isAvailable: true,
        ...(input.companyId
          ? { companyId: input.companyId }
          : { OR: [{ companyId: null }, { company: { isActive: true, endedAt: null, suspendedAt: null } }] }),
      },
      orderBy: { name: "asc" },
      take: 300,
      select: { id: true, name: true, shop: { select: { name: true } }, company: { select: { legalName: true } } },
    }),
  );
  const cities = await withDbRetry(() =>
    prisma.city.findMany({ where: { id: { in: cityIds } }, select: { id: true, name: true } }),
  );
  return {
    missions: rows.map((row) => {
      const orders = row.kind === "COLLECT" ? row.collectOrders : row.orders;
      const status = missionStatus(row, row.kind === "COLLECT" ? collectAsOrders(row.collectOrders) : row.orders);
      return {
        id: row.id,
        reference: missionReference(row.id),
        order: row.checkoutId ? checkoutReference(row.checkoutId) : null,
        kind: row.kind,
        status,
        statusLabel: MISSION_STATUS_LABEL[status],
        city: cities.find((city) => city.id === row.cityId)?.name ?? null,
        courier: row.courier,
        feeCents: row.feeCents,
        currency: row.currency,
        createdAt: row.createdAt.toISOString(),
        shops: (row.stops as MissionStop[]).map((stop) => ({ id: stop.shopId, name: stop.name })),
        parcels: orders
          .filter((order) => !["CANCELLED", "REFUNDED"].includes(order.status))
          .map((order) => ({ id: order.id, title: order.product.title, shopId: order.shopId, pickedUp: Boolean(order.courierPickedUpAt) })),
        history: row.assignments.map((turn) => ({
          courier: turn.courierName,
          from: turn.startedAt.toISOString(),
          to: turn.endedAt?.toISOString() ?? null,
          end: turn.endReason,
          reason: turn.reason,
        })),
      };
    }),
    couriers: couriers.map((courier) => ({
      id: courier.id,
      name: courier.name,
      team: courier.company?.legalName ?? courier.shop?.name ?? "ShipShop",
    })),
  };
}

export type MissionAction =
  | { action: "assign"; courierId: string; reason: string }
  | { action: "split"; courierId: string; shopId: string; reason: string }
  | { action: "merge"; intoId: string }
  | { action: "cancel" };

export async function runMissionAction(missionId: string, input: MissionAction, actor: { userId: string; companyId?: string }) {
  const { userId, companyId } = actor;
  if (input.action === "assign") {
    return transferMission({ missionId, courierId: input.courierId, actorUserId: userId, companyId, reason: input.reason });
  }
  const mission = await withDbRetry(() =>
    prisma.deliveryMission.findUnique({ where: { id: missionId }, include: { courier: { select: { companyId: true } } } }),
  );
  if (!mission || (companyId && mission.courier?.companyId !== companyId)) throw new DeliveryError("Mission introuvable", 404);

  if (input.action === "split") {
    const courier = await withDbRetry(() => prisma.courier.findUnique({ where: { id: input.courierId } }));
    if (!courier || courier.archivedAt || !courier.isAvailable) throw new DeliveryError("Livreur indisponible", 409);
    if (companyId && courier.companyId !== companyId) {
      throw new DeliveryError("Ce livreur ne fait pas partie de votre société", 403);
    }
    const split = await prisma.$transaction((tx) =>
      splitMission(tx, { missionId, shopId: input.shopId, courier, actorUserId: userId, reason: input.reason }),
    );
    if (!split) throw new DeliveryError("Ces colis sont déjà partis : utilisez le transfert", 409);
    void Promise.allSettled(split.orders.map((order) => notifyCourierJob(order.id)));
    return { missionId: split.missionId };
  }
  // Regrouper ou annuler change ce que le client a payé : équipe seulement.
  if (companyId) throw new DeliveryError("Réservé à l'équipe ShipShop", 403);
  if (input.action === "merge") {
    try {
      const moved = await prisma.$transaction((tx) =>
        mergeMissions(tx, { intoId: input.intoId, fromId: missionId, actorUserId: userId }),
      );
      void Promise.allSettled(moved.map((id) => notifyCourierJob(id)));
      return { missionId: input.intoId };
    } catch (error) {
      throw new DeliveryError(error instanceof Error ? error.message : "Regroupement impossible", 409);
    }
  }
  if (mission.kind !== "COLLECT") throw new DeliveryError("Seule une collecte s'annule ici", 409);
  const done = await prisma.$transaction((tx) => dissolveCollect(tx, missionId, userId));
  if (!done) throw new DeliveryError("Un colis est déjà pris : transférez la collecte", 409);
  return { missionId };
}
