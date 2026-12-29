/**
 * Tâche périodique : nouvelle recherche de livreur pour les commandes en
 * livraison payées sans livreur (personne de libre au moment du paiement).
 * Lancée par le worker de notifications (scripts/notify-worker.mts, toutes
 * les 2 min) et par /api/notify/tick.
 *
 * - même choix qu'au paiement (findBestCourier) : le livreur le plus proche
 *   de la boutique, qui doit d'abord y récupérer le colis ;
 * - attribution conditionnelle (toujours payée, toujours sans livreur) : un
 *   vendeur qui attribue à la main au même moment garde la main, et deux
 *   workers ne se doublent pas ;
 * - notifications (client, livreur) après validation, comme l'attribution
 *   manuelle.
 */
import { releaseShippingToCourier } from "@/lib/checkout";
import { findBestCourier } from "@/lib/courier-match";
import { courierNote } from "@/lib/delivery/event-note";
import { notifyCourierJob, notifyOrderEvent } from "@/lib/messaging/notify";
import { companyRates } from "@/lib/shipping";
import { notifyCollectRun } from "@/lib/shipments/collect-run";
import { moveRun, nextRunCourier, RUN_KINDS } from "@/lib/shipments/issue-run";
import { followCourierChange, setMissionCourier } from "@/lib/delivery/mission";
import { findMissionCourier, missionCourier, refusedBy } from "@/lib/delivery/mission-actions";
import { prisma, withDbRetry } from "@/lib/prisma";

/** Laisse le vendeur attribuer lui-même juste après le paiement. */
export const COURIER_RETRY_GRACE_MS = 2 * 60_000;
/** Au-delà, la commande est trop ancienne pour une attribution automatique. */
export const COURIER_RETRY_MAX_AGE_MS = 3 * 24 * 60 * 60_000;
/** Commande sortie du circuit : plus de recherche. */
const STOPPED_STAGES = ["DELIVERY_FAILED", "RETURNED", "CANCELLED"];

export async function runCourierRetryJob(opts: { limit?: number; now?: Date } = {}) {
  const now = opts.now ?? new Date();
  const waiting = await withDbRetry(() =>
    prisma.order.findMany({
      where: {
        fulfillmentType: "DELIVERY",
        // En préparation sans livreur : un refus peut arriver pendant que la boutique emballe.
        status: { in: ["PAID", "FULFILLING"] },
        courierId: null,
        // Colis pour une autre ville : remis à un transporteur, pas à un livreur.
        NOT: { handover: { shipment: { isNot: null } } },
        deliveryLat: { not: null },
        deliveryLng: { not: null },
        createdAt: {
          lte: new Date(now.getTime() - COURIER_RETRY_GRACE_MS),
          gte: new Date(now.getTime() - COURIER_RETRY_MAX_AGE_MS),
        },
        OR: [{ deliveryStage: null }, { deliveryStage: { notIn: STOPPED_STAGES } }],
      },
      // Les plus anciennes d'abord : elles attendent depuis le plus longtemps.
      orderBy: { createdAt: "asc" },
      take: opts.limit ?? 25,
      select: {
        id: true,
        shopId: true,
        zoneId: true,
        deliveryCompanyId: true,
        replacesClaim: { select: { company: { select: { suspendedAt: true } } } },
        missionId: true,
        status: true,
        deliveryLat: true,
        deliveryLng: true,
        deliveryCommune: true,
        deliveryCityId: true,
        zone: { select: { kind: true } },
      },
    }),
  );

  const summary = { checked: waiting.length, assigned: 0, waiting: 0, failed: 0 };
  const assigned: string[] = [];
  for (const order of waiting) {
    if (order.deliveryLat == null || order.deliveryLng == null) continue;
    try {
      const request = {
        destLat: order.deliveryLat,
        destLng: order.deliveryLng,
        commune: order.deliveryCommune,
        remoteZone: order.zone?.kind === "REMOTE",
        shopId: order.shopId,
        zoneId: order.zoneId,
      };
      // Mission : d'abord le livreur qui a déjà les autres articles, jamais un qui l'a refusée.
      const held = order.missionId ? await missionCourier(order.missionId, request) : null;
      const excludeIds = held?.excludeIds;
      let best =
        held?.proposal ??
        (await findBestCourier({ ...request, companyId: order.deliveryCompanyId, excludeIds }));
      // La société facturée n'a plus personne : Kwetu Shop en prend une autre,
      // sans changer le prix déjà payé.
      let companyId = order.deliveryCompanyId;
      // Remplacement d'un colis perdu : la même société le livre elle-même.
      if (!best && companyId && order.deliveryCityId && (!order.replacesClaim || order.replacesClaim.company.suspendedAt)) {
        const rates = await companyRates(order.deliveryCityId);
        best = await findBestCourier({ ...request, companyIds: rates.map((rate) => rate.companyId), excludeIds });
        companyId = best?.courier.companyId ?? companyId;
      }
      if (!best) {
        summary.waiting += 1;
        continue;
      }
      const note = courierNote(best.courier.name);
      const done = await withDbRetry(() =>
        prisma.$transaction(async (tx) => {
          const status = order.status === "FULFILLING" ? ("FULFILLING" as const) : ("ASSIGNED" as const);
          const claimed = await tx.order.updateMany({
            where: { id: order.id, status: order.status, courierId: null },
            data: {
              deliveryCompanyId: companyId,
              courierId: best.courier.id,
              status,
              deliveryStage: "ASSIGNED",
              deliveryStageAt: new Date(),
              courierDistanceKm: best.eta.distanceKm,
              etaMinutes: best.eta.etaMinutes,
              etaAt: best.eta.etaAt,
            },
          });
          if (claimed.count === 0) return false;
          await tx.deliveryEvent.create({
            data: { orderId: order.id, status, note, actorUserId: null },
          });
          await followCourierChange(
            tx,
            { ...order, courierId: null },
            best.courier,
            { courierDistanceKm: best.eta.distanceKm, etaMinutes: best.eta.etaMinutes, etaAt: best.eta.etaAt },
            null,
          );
          const fresh = await tx.order.findUnique({
            where: { id: order.id },
            select: { escrowReleasedAt: true },
          });
          if (fresh?.escrowReleasedAt) await releaseShippingToCourier(tx, order.id);
          return true;
        }),
      );
      if (done) {
        summary.assigned += 1;
        assigned.push(order.id);
      }
    } catch (error) {
      summary.failed += 1;
      console.error("[courier-retry]", order.id, error);
    }
  }

  await retryCollectRuns(now);
  await retryIssueRuns(now);

  // Comme l'attribution manuelle : le client est prévenu, le livreur reçoit la course.
  await Promise.allSettled(
    assigned.flatMap((id) => [notifyOrderEvent(id, "COURIER_ASSIGNED"), notifyCourierJob(id)]),
  );
  return summary;
}

/** Collectes entre boutiques restées sans livreur (refus, personne de libre). */
async function retryCollectRuns(now: Date) {
  const waiting = await withDbRetry(() =>
    prisma.deliveryMission.findMany({
      where: {
        kind: "COLLECT",
        courierId: null,
        releasedAt: null,
        refundedAt: null,
        createdAt: { gte: new Date(now.getTime() - COURIER_RETRY_MAX_AGE_MS) },
      },
      include: {
        orders: true,
        collectOrders: {
          select: {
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
          },
        },
        assignments: true,
        courier: { select: { id: true, name: true, companyId: true } },
      },
      take: 10,
    }),
  );
  for (const mission of waiting) {
    try {
      const { proposal } = await findMissionCourier({ ...mission, orders: [] }, refusedBy(mission.assignments));
      if (!proposal) continue;
      await prisma.$transaction((tx) =>
        setMissionCourier(tx, mission.id, proposal.courier, "REASSIGNED", null),
      );
      await notifyCollectRun(mission.id);
    } catch (error) {
      console.error("[collect-retry]", mission.id, error);
    }
  }
}

/** Trajets payés après un signalement, sans livreur : un autre prend la course au même prix. */
async function retryIssueRuns(now: Date) {
  const waiting = await withDbRetry(() =>
    prisma.deliveryMission.findMany({
      where: {
        kind: { in: [...RUN_KINDS] },
        courierId: null,
        releasedAt: null,
        refundedAt: null,
        createdAt: { gte: new Date(now.getTime() - COURIER_RETRY_MAX_AGE_MS) },
      },
      select: { id: true, stops: true, cityId: true, assignments: { select: { courierId: true, endReason: true } } },
      take: 10,
    }),
  );
  for (const run of waiting) {
    try {
      const to = await nextRunCourier(run, refusedBy(run.assignments));
      if (to) await moveRun(run.id, { from: null, to, reason: "REASSIGNED", actorUserId: null });
    } catch (error) {
      console.error("[issue-run-retry]", run.id, error);
    }
  }
}
