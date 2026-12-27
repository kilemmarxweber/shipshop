/**
 * Course non retirée après une heure : le livreur peut la céder. Un seul
 * livreur est sollicité à la fois ; la mission ne change de mains qu'à son
 * acceptation. Personne : elle reste au premier et la société est alertée.
 */
import { cessionDelayMs, isCessionDue, offerTtlMs } from "@/lib/delivery/cession-rules";
import { CLOSED_ORDER_STATUSES, handOrdersTo, setMissionCourier, type MissionStop } from "@/lib/delivery/mission";
import { findMissionCourier, refusedBy } from "@/lib/delivery/mission-actions";
import { courierForUser, DeliveryError } from "@/lib/delivery/service";
import { notifyCourierJob, notifyOrderEvent } from "@/lib/messaging/notify";
import { parseCurrency, shopFxRates } from "@/lib/money";
import { enqueueNotificationSafe } from "@/lib/notify/engine";
import { notifyCourierRemoved, scheduleNotice } from "@/lib/notify/order-notices";
import { courierNetCents, loadFeeRates, orderRateDate } from "@/lib/platform-fees";
import { prisma, withDbRetry } from "@/lib/prisma";

const missionInclude = {
  orders: {
    include: {
      zone: { select: { kind: true } },
      parcelLabel: { select: { collectedAt: true } },
      shop: { select: { ownerUserId: true } },
    },
  },
  assignments: { orderBy: { startedAt: "asc" as const } },
  courier: { select: { id: true, name: true, companyId: true, userId: true } },
};

async function loadMission(missionId: string) {
  return withDbRetry(() =>
    prisma.deliveryMission.findUnique({ where: { id: missionId }, include: missionInclude }),
  );
}

type Mission = NonNullable<Awaited<ReturnType<typeof loadMission>>>;

const openOrders = (mission: Mission) =>
  mission.orders.filter((order) => !(CLOSED_ORDER_STATUSES as readonly string[]).includes(order.status));

/** Tous les colis de la course sont encore à la boutique. */
const untouched = (mission: Mission) =>
  mission.kind === "DELIVERY" &&
  openOrders(mission).length > 0 &&
  openOrders(mission).every(
    (order) => order.courierId === mission.courierId && !order.courierPickedUpAt && ["PAID", "ASSIGNED", "FULFILLING"].includes(order.status),
  );

const currentTurn = (mission: Mission) =>
  mission.assignments.find((turn) => !turn.endedAt && turn.courierId === mission.courierId);

async function notify(userId: string | null | undefined, key: string, title: string, body: string, href: string) {
  if (!userId) return;
  await enqueueNotificationSafe({
    userId,
    eventType: "COURIER_CESSION",
    category: "delivery",
    priority: "high",
    title,
    body,
    href,
    dedupeKey: key,
  });
}

/** Personne ne prend la course : la société du livreur et la boutique le savent. */
async function alertNobody(mission: Mission) {
  const companyId = mission.courier?.companyId;
  const members = companyId
    ? await withDbRetry(() =>
        prisma.courierCompanyMember.findMany({ where: { companyId }, select: { userId: true } }),
      )
    : [];
  const shops = openOrders(mission).map((order) => order.shop.ownerUserId);
  const body = `${mission.courier?.name ?? "Le livreur"} n'a pas retiré le colis et aucun autre livreur n'est disponible.`;
  for (const userId of new Set([...members.map((row) => row.userId), ...shops])) {
    await notify(userId, `cession-nobody:${mission.id}:${currentTurn(mission)?.id}:${userId}`, "Course en attente", body, "/shops/orders");
  }
}

/** Sollicite le meilleur livreur qui n'a pas encore été consulté pour cette course. */
async function offerNext(missionId: string) {
  const mission = await loadMission(missionId);
  const turn = mission && currentTurn(mission);
  if (!mission || !mission.courierId || !turn || !untouched(mission)) return false;
  const asked = await withDbRetry(() =>
    prisma.missionOffer.findMany({
      where: { missionId, createdAt: { gte: turn.startedAt } },
      select: { toCourierId: true },
    }),
  );
  const excluded = [mission.courierId, ...refusedBy(mission.assignments), ...asked.map((row) => row.toCourierId)];
  const { proposal } = await findMissionCourier(
    { ...mission, collectOrders: [] },
    excluded,
    { withAccount: true },
  );
  const target = proposal?.courier;
  if (!target) {
    await alertNobody(mission);
    return false;
  }
  const account = await withDbRetry(() =>
    prisma.courier.findUnique({ where: { id: target.id }, select: { userId: true } }),
  );
  try {
    const offer = await prisma.missionOffer.create({
      data: {
        missionId,
        fromCourierId: mission.courierId,
        toCourierId: target.id,
        expiresAt: new Date(Date.now() + offerTtlMs()),
      },
    });
    const shops = (mission.stops as MissionStop[]).map((stop) => stop.name).join(" → ");
    await notify(account?.userId, `cession-offer:${offer.id}`, "Course à reprendre", `${shops} → ${openOrders(mission)[0]?.deliveryCommune ?? "client"}`, "/courier");
  } catch (error) {
    // Proposition déjà en cours (index unique) : rien à ajouter.
    if ((error as { code?: string }).code !== "P2002") throw error;
  }
  return true;
}

/** Le livreur accepte de céder sa course. */
export async function cedeMission(userId: string, missionId: string) {
  const courier = await courierForUser(userId);
  const mission = await loadMission(missionId);
  if (!mission || mission.courierId !== courier.id) throw new DeliveryError("Mission introuvable", 404);
  if (!untouched(mission)) throw new DeliveryError("Vous avez déjà un colis : demandez un transfert", 409);
  const turn = currentTurn(mission);
  if (!turn || !isCessionDue(turn.startedAt)) {
    throw new DeliveryError(`La course se cède après ${Math.round(cessionDelayMs() / 60_000)} minutes sans retrait`, 409);
  }
  const pending = await withDbRetry(() =>
    prisma.missionOffer.count({ where: { missionId, status: "PENDING" } }),
  );
  return { offered: pending > 0 || (await offerNext(missionId)) };
}

/** Le livreur sollicité prend la course, ou la laisse. */
export async function answerOffer(userId: string, offerId: string, accept: boolean) {
  const courier = await courierForUser(userId);
  const offer = await withDbRetry(() => prisma.missionOffer.findUnique({ where: { id: offerId } }));
  if (!offer || offer.toCourierId !== courier.id) throw new DeliveryError("Proposition introuvable", 404);
  if (offer.status !== "PENDING" || offer.expiresAt < new Date()) {
    throw new DeliveryError("Cette proposition n'est plus disponible", 409);
  }
  const close = (status: string) =>
    prisma.missionOffer.updateMany({ where: { id: offerId, status: "PENDING" }, data: { status, decidedAt: new Date() } });
  if (!accept) {
    await close("DECLINED");
    await offerNext(offer.missionId);
    return { accepted: false };
  }
  const me = await withDbRetry(() => prisma.courier.findUniqueOrThrow({ where: { id: courier.id } }));
  if (!me.isAvailable || me.archivedAt) throw new DeliveryError("Passez disponible pour prendre la course", 409);
  const mission = await loadMission(offer.missionId);
  if (!mission || mission.courierId !== offer.fromCourierId || !untouched(mission)) {
    await close("CANCELLED");
    throw new DeliveryError("Cette course n'est plus à reprendre", 409);
  }
  const orders = openOrders(mission);
  const ids = orders.map((order) => order.id);
  const from = mission.courier?.name ?? "—";

  await prisma.$transaction(async (tx) => {
    if ((await tx.missionOffer.updateMany({ where: { id: offerId, status: "PENDING" }, data: { status: "ACCEPTED", decidedAt: new Date() } })).count !== 1) {
      throw new DeliveryError("Cette proposition n'est plus disponible", 409);
    }
    // Verrouille les commandes : un retrait au même instant annule la cession.
    const locked = await tx.order.updateMany({
      where: { id: { in: ids }, courierId: offer.fromCourierId, courierPickedUpAt: null },
      data: { updatedAt: new Date() },
    });
    const held = await tx.deliveryMission.updateMany({
      where: { id: mission.id, courierId: offer.fromCourierId },
      data: { updatedAt: new Date() },
    });
    if (locked.count !== ids.length || held.count !== 1) throw new DeliveryError("Cette course n'est plus à reprendre", 409);
    await handOrdersTo(tx, orders, me, {}, `Course cédée par ${from} à ${me.name}`, userId);
    // Livreur d'une autre société : le prix payé par le client ne change pas.
    if (me.companyId && orders.some((order) => order.deliveryCompanyId && order.deliveryCompanyId !== me.companyId)) {
      await tx.order.updateMany({ where: { id: { in: ids } }, data: { deliveryCompanyId: me.companyId } });
    }
    await setMissionCourier(tx, mission.id, me, "REASSIGNED", userId);
  });

  for (const id of ids) {
    scheduleNotice("course ceded", () => notifyCourierRemoved(id, offer.fromCourierId, "reassigned"));
  }
  void Promise.allSettled(ids.flatMap((id) => [notifyCourierJob(id), notifyOrderEvent(id, "COURIER_ASSIGNED")]));
  for (const ownerId of new Set(orders.map((order) => order.shop.ownerUserId))) {
    await notify(ownerId, `cession-done:${offerId}:${ownerId}`, "Livreur remplacé", `${me.name} reprend la course de ${from}.`, "/shops/orders");
  }
  return { accepted: true, missionId: mission.id };
}

/** Tâche périodique : rappelle les courses en retard et passe les propositions sans réponse. */
export async function runCessionJob(now = new Date()) {
  const summary = { reminded: 0, expired: 0 };
  const stale = await withDbRetry(() =>
    prisma.missionOffer.findMany({ where: { status: "PENDING", expiresAt: { lt: now } }, take: 50 }),
  );
  for (const offer of stale) {
    const done = await prisma.missionOffer.updateMany({
      where: { id: offer.id, status: "PENDING" },
      data: { status: "EXPIRED", decidedAt: now },
    });
    if (!done.count) continue;
    summary.expired += 1;
    await offerNext(offer.missionId).catch((error) => console.error("[cession]", offer.missionId, error));
  }

  const late = await withDbRetry(() =>
    prisma.missionAssignment.findMany({
      where: {
        endedAt: null,
        cessionRemindedAt: null,
        startedAt: { lte: new Date(now.getTime() - cessionDelayMs()), gte: new Date(now.getTime() - 3 * 86_400_000) },
        // Seulement des courses encore à retirer : les autres ne doivent pas occuper la file.
        mission: {
          kind: "DELIVERY",
          orders: { some: { status: { in: ["PAID", "ASSIGNED", "FULFILLING"] }, courierPickedUpAt: null } },
        },
      },
      orderBy: { startedAt: "asc" },
      take: 50,
      select: { id: true, missionId: true },
    }),
  );
  for (const turn of late) {
    const mission = await loadMission(turn.missionId);
    const claimed = await prisma.missionAssignment.updateMany({
      where: { id: turn.id, cessionRemindedAt: null },
      data: { cessionRemindedAt: now },
    });
    // Marquée même si elle n'est plus éligible : elle sort de la file.
    if (!claimed.count || !mission || currentTurn(mission)?.id !== turn.id || !untouched(mission)) continue;
    summary.reminded += 1;
    await notify(
      mission.courier?.userId,
      `cession-remind:${turn.id}`,
      "Colis toujours pas retiré",
      "Vous pouvez céder cette course à un autre livreur.",
      "/courier",
    );
  }
  return summary;
}

/** Espace livreur : courses qu'on lui propose, et les siennes qu'il peut céder. */
export async function courierCessions(courier: { id: string; companyId: string | null }) {
  const now = new Date();
  const [offers, turns, pending, rates] = await Promise.all([
    withDbRetry(() =>
      prisma.missionOffer.findMany({
        where: { toCourierId: courier.id, status: "PENDING", expiresAt: { gt: now } },
        include: { mission: { include: { orders: { select: { deliveryCommune: true, status: true, createdAt: true, paidAt: true } } } } },
        orderBy: { createdAt: "asc" },
      }),
    ),
    withDbRetry(() =>
      prisma.missionAssignment.findMany({
        where: { courierId: courier.id, endedAt: null, startedAt: { lte: new Date(now.getTime() - cessionDelayMs()) } },
        select: { missionId: true },
      }),
    ),
    withDbRetry(() =>
      prisma.missionOffer.findMany({ where: { fromCourierId: courier.id, status: "PENDING" }, select: { missionId: true } }),
    ),
    loadFeeRates(),
  ]);
  return {
    lateMissionIds: new Set(turns.map((turn) => turn.missionId)),
    offeredMissionIds: new Set(pending.map((offer) => offer.missionId)),
    // Ni nom ni téléphone du client avant d'avoir accepté.
    offers: offers.map((offer) => ({
      id: offer.id,
      shops: (offer.mission.stops as MissionStop[]).map((stop) => stop.name),
      destination: offer.mission.orders.find((order) => order.deliveryCommune)?.deliveryCommune ?? null,
      distanceKm: offer.mission.distanceKm,
      etaMinutes: offer.mission.etaMinutes,
      gainCents: courier.companyId
        ? 0
        : courierNetCents(offer.mission.feeCents, parseCurrency(offer.mission.currency), shopFxRates(), rates(orderRateDate(offer.mission.orders[0] ?? offer.mission)).shippingFeeBps),
      currency: parseCurrency(offer.mission.currency),
      expiresAt: offer.expiresAt.toISOString(),
    })),
  };
}
