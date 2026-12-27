/**
 * Ce qu'on fait sur une mission : le livreur accepte ou refuse, l'équipe ou la
 * société transfère. Chaque changement de responsable reste dans l'historique.
 */
import { findBestCourier, proposeCouriers, type CourierProposal } from "@/lib/courier-match";
import {
  CLOSED_ORDER_STATUSES,
  handOrdersTo,
  setMissionCourier,
  type MissionStop,
} from "@/lib/delivery/mission";
import { applyCourierAction, courierForUser, DeliveryError } from "@/lib/delivery/service";
import { currentStage, type DeliveryStage } from "@/lib/delivery/stages";
import { notifyCourierJob, notifyOrderEvent } from "@/lib/messaging/notify";
import {
  notifyCourierRemoved,
  notifyShopCourierChanged,
  notifyTransferRequested,
  scheduleNotice,
} from "@/lib/notify/order-notices";
import { prisma, withDbRetry } from "@/lib/prisma";
import { companyRates } from "@/lib/shipping";
import { notifyCollectRun } from "@/lib/shipments/collect-run";
import { inHand, isIssueRun, moveRun, nextRunCourier } from "@/lib/shipments/issue-run";

const missionOrder = {
  id: true,
  shopId: true,
  status: true,
  courierId: true,
  courierPickedUpAt: true,
  returnedAt: true,
  deliveryStage: true,
  deliveryCompanyId: true,
  deliveryCityId: true,
  deliveryCommune: true,
  deliveryLat: true,
  deliveryLng: true,
  zoneId: true,
  zone: { select: { kind: true } },
  parcelLabel: { select: { collectedAt: true } },
} as const;

async function loadMission(missionId: string) {
  return withDbRetry(() =>
    prisma.deliveryMission.findUnique({
      where: { id: missionId },
      include: {
        orders: { select: missionOrder },
        collectOrders: { select: missionOrder },
        assignments: { orderBy: { startedAt: "asc" } },
        courier: { select: { id: true, name: true, companyId: true } },
      },
    }),
  );
}

type Mission = NonNullable<Awaited<ReturnType<typeof loadMission>>>;

/** Commandes encore attendues : livraison, ou collecte vers la boutique qui expédie. */
const openOrdersOf = (mission: Mission) =>
  (mission.kind === "COLLECT" ? mission.collectOrders : mission.orders).filter(
    (order) => !(CLOSED_ORDER_STATUSES as readonly string[]).includes(order.status),
  );

/** Livreurs qui ont refusé cette mission : on ne la leur repropose pas. */
export const refusedBy = (assignments: { courierId: string; endReason: string | null }[]) =>
  assignments.filter((row) => row.endReason === "REFUSED").map((row) => row.courierId);

/** Meilleur remplaçant, de préférence dans la société dont le tarif a été payé. */
export async function findMissionCourier(
  mission: Mission,
  excludeIds: string[],
  /** Proposition à accepter dans l'application : il faut un compte. */
  opts: { withAccount?: boolean } = {},
): Promise<{ proposal: CourierProposal | null; companyId: string | null }> {
  const order = openOrdersOf(mission)[0];
  const stops = mission.stops as MissionStop[];
  if (!order || stops.length === 0) return { proposal: null, companyId: null };
  const collect = mission.kind === "COLLECT";
  const last = stops[stops.length - 1]!;
  const destLat = collect ? last.lat : order.deliveryLat;
  const destLng = collect ? last.lng : order.deliveryLng;
  if (destLat == null || destLng == null) return { proposal: null, companyId: null };
  const request = {
    destLat,
    destLng,
    commune: collect ? null : order.deliveryCommune,
    remoteZone: !collect && order.zone?.kind === "REMOTE",
    shopId: stops[0]!.shopId,
    zoneId: collect ? null : order.zoneId,
    excludeIds,
    withAccount: collect || opts.withAccount,
  };
  let companyId = collect ? null : order.deliveryCompanyId;
  let proposal = collect ? null : await findBestCourier({ ...request, companyId });
  const cityId = collect ? mission.cityId : order.deliveryCityId;
  // La société facturée n'a plus personne : une autre, sans changer le prix payé.
  if (!proposal && cityId && (companyId || collect)) {
    const rates = await companyRates(cityId);
    if (rates.length) {
      proposal = await findBestCourier({ ...request, companyIds: rates.map((rate) => rate.companyId) });
      if (!collect) companyId = proposal?.courier.companyId ?? companyId;
    }
  }
  if (!proposal && !companyId) proposal = await findBestCourier(request);
  return { proposal, companyId };
}

/** Le livreur déjà sur la mission, s'il peut encore prendre une course. */
export async function missionCourier(
  missionId: string,
  request: Parameters<typeof proposeCouriers>[0],
) {
  const mission = await withDbRetry(() =>
    prisma.deliveryMission.findUnique({
      where: { id: missionId },
      select: { courierId: true, assignments: { select: { courierId: true, endReason: true } } },
    }),
  );
  const excludeIds = refusedBy(mission?.assignments ?? []);
  const current = mission?.courierId
    ? (await proposeCouriers({ ...request, limit: 500 })).find((row) => row.courier.id === mission.courierId)
    : null;
  return { proposal: current ?? null, excludeIds };
}

async function ownMission(userId: string, missionId: string) {
  const courier = await courierForUser(userId);
  const mission = await loadMission(missionId);
  // Même réponse : ne rien dire des missions des autres.
  if (!mission || mission.courierId !== courier.id) throw new DeliveryError("Mission introuvable", 404);
  return { courier, mission };
}

export async function acceptMission(userId: string, missionId: string) {
  const { courier, mission } = await ownMission(userId, missionId);
  if (mission.kind === "DELIVERY") {
    for (const order of openOrdersOf(mission)) {
      if (order.courierId !== courier.id || currentStage(order) !== "ASSIGNED") continue;
      await applyCourierAction({ userId, orderId: order.id, action: "accept" });
    }
  }
  await withDbRetry(() =>
    prisma.deliveryMission.updateMany({
      where: { id: mission.id, courierId: courier.id, acceptedAt: null },
      data: { acceptedAt: new Date() },
    }),
  );
}

/**
 * Refus avant tout retrait : un autre livreur est cherché aussitôt ; sinon la
 * mission attend (relance automatique).
 */
export async function refuseMission(userId: string, missionId: string) {
  const { courier, mission } = await ownMission(userId, missionId);
  if (isIssueRun(mission.kind)) {
    if (mission.releasedAt || mission.refundedAt) throw new DeliveryError("Cette course est déjà terminée", 409);
    if (inHand(mission)) throw new DeliveryError("Vous avez déjà l'article : allez jusqu'au bout de la course", 409);
    const to = await nextRunCourier(mission, [...refusedBy(mission.assignments), courier.id]);
    await moveRun(mission.id, { from: courier.id, to, reason: "REFUSED", actorUserId: userId });
    return { reassigned: Boolean(to) };
  }
  const orders = openOrdersOf(mission);
  const held =
    mission.kind === "COLLECT"
      ? orders.some((order) => order.parcelLabel?.collectedAt)
      : mission.orders.some((order) => order.courierId === courier.id && order.courierPickedUpAt);
  if (held) throw new DeliveryError("Vous avez déjà un colis : demandez un transfert", 409);

  const refused = [...refusedBy(mission.assignments), courier.id];
  const { proposal, companyId } = await findMissionCourier(mission, refused);
  const next = proposal?.courier ?? null;
  const eta = proposal
    ? {
        courierDistanceKm: proposal.eta.distanceKm,
        etaMinutes: proposal.eta.etaMinutes,
        etaAt: proposal.eta.etaAt,
      }
    : {};
  const note = next
    ? `Mission refusée par ${courier.name}, reprise par ${next.name}`
    : `Mission refusée par ${courier.name} : en attente d'un livreur`;

  await prisma.$transaction(async (tx) => {
    // Verrou : un transfert ou un second refus au même moment ne passe pas.
    const locked = await tx.deliveryMission.updateMany({
      where: { id: mission.id, courierId: courier.id },
      data: { updatedAt: new Date() },
    });
    if (locked.count !== 1) throw new DeliveryError("La mission a changé, réessayez", 409);
    if (mission.kind === "DELIVERY") {
      const mine = orders.filter((order) => order.courierId === courier.id && !order.courierPickedUpAt);
      if (next) {
        if (companyId) {
          await tx.order.updateMany({
            where: { id: { in: mine.map((order) => order.id) } },
            data: { deliveryCompanyId: companyId },
          });
        }
        await handOrdersTo(tx, mine, next, eta, note, userId);
      } else {
        for (const order of mine) {
          const status = order.status === "ASSIGNED" ? ("PAID" as const) : order.status;
          await tx.order.update({
            where: { id: order.id },
            data: {
              courierId: null,
              status,
              deliveryStage: "PENDING",
              deliveryStageAt: new Date(),
              courierAcceptedAt: null,
              courierAtStoreAt: null,
              courierDistanceKm: null,
              etaMinutes: null,
              etaAt: null,
            },
          });
          await tx.deliveryEvent.create({ data: { orderId: order.id, status, note, actorUserId: userId } });
        }
      }
    }
    await setMissionCourier(tx, mission.id, next, "REFUSED", userId);
  });
  if (next && mission.kind === "DELIVERY") {
    // Celui qui refuse le sait déjà.
    announceCourierChange(orders.map((order) => order.id), null);
  } else if (next) {
    scheduleNotice("collect run", () => notifyCollectRun(mission.id));
  }
  return { reassigned: Boolean(next) };
}

/** Nouveau livreur avant retrait : lui, l'ancien, le client, la boutique et leurs sociétés le savent. */
export function announceCourierChange(orderIds: string[], previousCourierId: string | null) {
  for (const id of orderIds) {
    scheduleNotice("courier changed", () =>
      Promise.allSettled([
        ...(previousCourierId ? [notifyCourierRemoved(id, previousCourierId, "reassigned")] : []),
        notifyCourierJob(id),
        notifyOrderEvent(id, "COURIER_ASSIGNED"),
        notifyShopCourierChanged(id),
      ]),
    );
  }
}

/** Colis en route, qu'un autre livreur peut reprendre en le scannant. */
export const TRANSFERABLE: ReadonlySet<DeliveryStage> = new Set([
  "PICKED_UP",
  "IN_TRANSIT",
  "NEAR_DESTINATION",
  "ARRIVED",
]);

/**
 * L'équipe (ou la société, parmi ses livreurs) confie la mission à un autre
 * livreur. Les colis pas encore retirés changent tout de suite ; un colis déjà
 * en route reste au premier livreur jusqu'au scan du second.
 */
export async function transferMission(input: {
  missionId: string;
  courierId: string;
  actorUserId: string;
  /** Société qui agit : seulement entre ses livreurs. */
  companyId?: string;
  reason?: string;
}) {
  const mission = await loadMission(input.missionId);
  if (!mission || (input.companyId && mission.courier?.companyId !== input.companyId)) {
    throw new DeliveryError("Mission introuvable", 404);
  }
  if (input.courierId === mission.courierId) throw new DeliveryError("Ce livreur a déjà cette mission", 409);
  const target = await withDbRetry(() =>
    prisma.courier.findUnique({
      where: { id: input.courierId },
      include: { company: { select: { isActive: true, endedAt: true } } },
    }),
  );
  const companyOff = target?.company && (!target.company.isActive || target.company.endedAt);
  if (!target || !target.isAvailable || target.archivedAt || companyOff) {
    throw new DeliveryError("Livreur indisponible", 409);
  }
  if (input.companyId && target.companyId !== input.companyId) {
    throw new DeliveryError("Ce livreur ne fait pas partie de votre société", 403);
  }
  if (mission.kind !== "DELIVERY" && !target.userId) {
    throw new DeliveryError("Cette course se valide avec l'application : ce livreur n'a pas de compte", 409);
  }
  if (isIssueRun(mission.kind)) {
    if (mission.releasedAt || mission.refundedAt || inHand(mission)) {
      throw new DeliveryError("Plus rien à confier sur cette course", 409);
    }
    await moveRun(mission.id, {
      from: mission.courierId,
      to: target,
      reason: "REASSIGNED",
      actorUserId: input.actorUserId,
      note: input.reason,
    });
    return { waiting: 1, moving: 0 };
  }

  const orders = openOrdersOf(mission);
  const waiting = orders.filter(
    (order) => !order.courierPickedUpAt && ["PAID", "ASSIGNED", "FULFILLING"].includes(order.status),
  );
  const moving =
    mission.kind === "DELIVERY"
      ? orders.filter((order) => order.courierPickedUpAt && !order.returnedAt && TRANSFERABLE.has(currentStage(order)))
      : [];
  const collect = mission.kind === "COLLECT";
  if (!waiting.length && !moving.length) throw new DeliveryError("Plus rien à confier sur cette mission", 409);
  const name = mission.courier?.name ?? "—";
  const why = input.reason ? ` · motif : ${input.reason}` : "";

  await prisma.$transaction(async (tx) => {
    const locked = await tx.deliveryMission.updateMany({
      where: { id: mission.id, courierId: mission.courierId },
      data: { updatedAt: new Date() },
    });
    if (locked.count !== 1) throw new DeliveryError("La mission a changé, réessayez", 409);
    if (collect) {
      // Colis pas encore déposés : le nouveau livreur les scanne à son tour.
      await tx.parcelLabel.updateMany({
        where: { orderId: { in: orders.map((order) => order.id) }, depositedAt: null },
        data: { collectedAt: null },
      });
    } else {
      await handOrdersTo(tx, waiting, target, {}, `Mission confiée à ${target.name} (avant : ${name})${why}`, input.actorUserId);
    }
    for (const order of moving) {
      await tx.deliveryEvent.create({
        data: {
          orderId: order.id,
          status: order.status,
          actorUserId: input.actorUserId,
          note: `Transfert demandé : ${name} remet le colis à ${target.name}, qui le scanne${why}`,
        },
      });
    }
    await setMissionCourier(tx, mission.id, target, moving.length ? "TRANSFERRED" : "REASSIGNED", input.actorUserId, input.reason);
  });

  const previous = mission.courierId;
  if (collect) {
    if (previous) {
      for (const order of waiting) {
        scheduleNotice("mission moved", () => notifyCourierRemoved(order.id, previous, "reassigned"));
      }
    }
    scheduleNotice("collect run", () => notifyCollectRun(mission.id));
  } else {
    announceCourierChange(waiting.map((order) => order.id), previous);
    // Colis en route : chacun sait ce qu'il a à faire avant le scan.
    for (const order of moving) {
      if (!order.courierId) continue;
      const move = { fromCourierId: order.courierId, toCourierId: target.id, turn: mission.assignments.length };
      scheduleNotice("transfer asked", () => notifyTransferRequested(order.id, move));
    }
  }
  return { waiting: waiting.length, moving: moving.length };
}
