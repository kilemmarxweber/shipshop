/** Alertes sans dépendre du GPS : retards, plaintes sans réponse, remises jamais scannées. */
import { prisma, withDbRetry } from "@/lib/prisma";
import { companyUserIds, platformUserIds, tell } from "@/lib/supervision/notify";
import { supervisionSettings } from "@/lib/supervision/service";
import { delayLevel, OPEN_COMPLAINTS } from "@/lib/supervision/rules";

export async function runSupervisionJob(now = new Date()) {
  const settings = await supervisionSettings();
  const summary = { late: 0, escalated: 0, transfers: 0 };

  const orders = await withDbRetry(() =>
    prisma.order.findMany({
      where: {
        fulfillmentType: "DELIVERY",
        deliveredAt: null,
        returnedAt: null,
        delayAlertLevel: { lt: 2 },
        // Au-delà de 3 jours, l'alerte n'apprend plus rien.
        deliveryDueAt: {
          lte: new Date(now.getTime() - settings.lateAlertMinutes * 60_000),
          gte: new Date(now.getTime() - 3 * 86_400_000),
        },
        status: { in: ["PAID", "ASSIGNED", "FULFILLING", "OUT_FOR_DELIVERY"] },
      },
      take: 100,
      orderBy: { deliveryDueAt: "asc" },
      select: {
        id: true, buyerId: true, delayAlertLevel: true, deliveryDueAt: true, courierPickedUpAt: true,
        courier: { select: { name: true, companyId: true } },
      },
    }),
  );
  const platform = orders.length ? await platformUserIds() : [];
  for (const order of orders) {
    const level = delayLevel(order.deliveryDueAt!, now, settings.lateAlertMinutes, settings.majorLateMinutes);
    if (level <= order.delayAlertLevel) continue;
    // Écriture conditionnelle : deux passages simultanés n'alertent qu'une fois.
    const claimed = await withDbRetry(() =>
      prisma.order.updateMany({
        where: { id: order.id, delayAlertLevel: order.delayAlertLevel },
        data: { delayAlertLevel: level },
      }),
    );
    if (!claimed.count) continue;
    summary.late += 1;
    const minutes = Math.round((now.getTime() - order.deliveryDueAt!.getTime()) / 60_000);
    const reference = order.id.slice(-8).toUpperCase();
    const where = order.courierPickedUpAt ? "colis récupéré" : "colis pas encore récupéré";
    const body = `Commande ${reference} : ${minutes} min après l'échéance, ${where}${order.courier ? `, livreur ${order.courier.name}` : ", sans livreur"}.`;
    const title = level === 2 ? "Retard important" : "Livraison en retard";
    await tell(platform, `late:${order.id}:${level}`, title, body, "/shops/admin/supervision");
    if (order.courier?.companyId) {
      await tell(await companyUserIds(order.courier.companyId), `late:${order.id}:${level}`, title, body, `/partner/${order.courier.companyId}`);
    }
    await tell([order.buyerId], `late-buyer:${order.id}:${level}`, "Votre livraison a du retard", `Commande ${reference} : nous suivons la situation. Vous pouvez la signaler depuis la commande.`, `/orders/${order.id}`);
  }

  const forgotten = await withDbRetry(() =>
    prisma.deliveryComplaint.findMany({
      where: {
        status: { in: OPEN_COMPLAINTS },
        escalatedAt: null,
        createdAt: { lte: new Date(now.getTime() - settings.complaintEscalationHours * 3600_000) },
      },
      take: 50,
    }),
  );
  for (const complaint of forgotten) {
    const claimed = await withDbRetry(() =>
      prisma.deliveryComplaint.updateMany({ where: { id: complaint.id, escalatedAt: null }, data: { escalatedAt: now } }),
    );
    if (!claimed.count) continue;
    summary.escalated += 1;
    await tell(await platformUserIds(), `complaint-escalated:${complaint.id}`, "Plainte sans résolution", `Commande ${complaint.orderId.slice(-8).toUpperCase()} : plainte ouverte depuis plus de ${settings.complaintEscalationHours} h.`, "/shops/admin/supervision");
  }

  // Transfert demandé mais le nouveau livreur n'a pas scanné le colis.
  const waiting = await withDbRetry(() =>
    prisma.missionAssignment.findMany({
      where: {
        endedAt: null,
        startedAt: {
          lte: new Date(now.getTime() - settings.transferAlertMinutes * 60_000),
          gte: new Date(now.getTime() - 86_400_000),
        },
        mission: { orders: { some: { courierPickedUpAt: { not: null }, deliveredAt: null, returnedAt: null } } },
      },
      include: { mission: { select: { orders: { select: { id: true, courierId: true, courierPickedUpAt: true, deliveredAt: true } } } } },
      take: 50,
    }),
  );
  for (const turn of waiting) {
    const pending = turn.mission.orders.filter((o) => o.courierPickedUpAt && !o.deliveredAt && o.courierId !== turn.courierId);
    if (!pending.length) continue;
    summary.transfers += 1;
    await tell(await platformUserIds(), `transfer-pending:${turn.id}`, "Remise entre livreurs non faite", `${turn.courierName} n'a pas scanné le colis ${pending[0]!.id.slice(-8).toUpperCase()}.`, "/shops/admin/supervision");
  }
  return summary;
}
