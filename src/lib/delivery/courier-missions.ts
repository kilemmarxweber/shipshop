/**
 * Espace livreur : ses missions (ce qu'il peut accepter ou refuser), les colis
 * à reprendre à un autre livreur, et ses collectes entre boutiques. Rien sur
 * les missions des autres.
 */
import { collectPayload } from "@/lib/collect";
import { courierCessions } from "@/lib/delivery/cession";
import { collectAsOrders, MISSION_STATUS_LABEL, missionReference, missionStatus, type MissionStop } from "@/lib/delivery/mission";
import { TRANSFERABLE } from "@/lib/delivery/mission-actions";
import { currentStage } from "@/lib/delivery/stages";
import { parseCurrency, shopFxRates } from "@/lib/money";
import { reachablePhone } from "@/lib/phone";
import { courierNetCents, loadFeeRates } from "@/lib/platform-fees";
import { prisma, withDbRetry } from "@/lib/prisma";

const OPEN = { status: { notIn: ["CANCELLED" as const, "REFUNDED" as const] } };

export async function courierMissions(courier: { id: string; companyId: string | null }) {
  const cessions = await courierCessions(courier);
  const [rows, transfers, rates] = await Promise.all([
    withDbRetry(() =>
      prisma.deliveryMission.findMany({
        where: {
          courierId: courier.id,
          OR: [
            { kind: "DELIVERY", orders: { some: { status: { in: ["PAID", "ASSIGNED", "FULFILLING", "OUT_FOR_DELIVERY", "AWAITING_CONFIRM"] } } } },
            { kind: "COLLECT", releasedAt: null, refundedAt: null },
          ],
        },
        orderBy: { createdAt: "desc" },
        take: 50,
        select: {
          id: true,
          kind: true,
          checkoutId: true,
          courierId: true,
          acceptedAt: true,
          createdAt: true,
          feeCents: true,
          currency: true,
          stops: true,
          orders: {
            where: OPEN,
            select: { id: true, shopId: true, status: true, deliveryStage: true, courierId: true, courierPickedUpAt: true },
          },
          collectOrders: {
            where: OPEN,
            select: {
              id: true,
              shopId: true,
              status: true,
              deliveryStage: true,
              courierPickedUpAt: true,
              parcelLabel: { select: { readyAt: true, collectedAt: true, depositedAt: true } },
            },
          },
        },
      }),
    ),
    // Colis encore chez un autre livreur, sur une mission qui est maintenant la sienne.
    withDbRetry(() =>
      prisma.order.findMany({
        where: {
          mission: { courierId: courier.id },
          courierId: { not: courier.id },
          courierPickedUpAt: { not: null },
          returnedAt: null,
          status: { in: ["OUT_FOR_DELIVERY", "FULFILLING", "ASSIGNED"] },
        },
        select: {
          id: true,
          status: true,
          deliveryStage: true,
          courierPickedUpAt: true,
          product: { select: { title: true } },
          shop: { select: { name: true } },
          courier: { select: { name: true, phone: true, lastLat: true, lastLng: true } },
        },
      }),
    ),
    loadFeeRates(),
  ]);

  const missions = rows.flatMap((row) => {
    if (row.kind !== "DELIVERY") return [];
    const mine = row.orders.filter((order) => order.courierId === courier.id);
    if (!mine.length) return [];
    const status = missionStatus(row, row.orders);
    return [
      {
        id: row.id,
        reference: missionReference(row.id),
        status,
        statusLabel: MISSION_STATUS_LABEL[status],
        jobIds: mine.map((order) => order.id),
        shops: (row.stops as MissionStop[]).map((stop) => stop.name),
        canAccept: !row.acceptedAt && mine.some((order) => currentStage(order) === "ASSIGNED"),
        canRefuse: mine.every((order) => !order.courierPickedUpAt),
        canCede:
          cessions.lateMissionIds.has(row.id) &&
          !cessions.offeredMissionIds.has(row.id) &&
          mine.every((order) => !order.courierPickedUpAt),
        /** Proposée à un autre livreur : reste la sienne jusqu'à son accord. */
        offered: cessions.offeredMissionIds.has(row.id),
      },
    ];
  });

  const collects = rows.flatMap((row) => {
    if (row.kind !== "COLLECT" || !row.collectOrders.length) return [];
    const stops = row.stops as MissionStop[];
    const lead = stops[stops.length - 1]!;
    const currency = parseCurrency(row.currency);
    const collected = row.collectOrders.filter((order) => order.parcelLabel?.collectedAt).length;
    const status = missionStatus(row, collectAsOrders(row.collectOrders));
    return [
      {
        id: row.id,
        reference: missionReference(row.id),
        status,
        statusLabel: MISSION_STATUS_LABEL[status],
        /** 0 : la somme est versée à sa société. */
        gainCents: courier.companyId ? 0 : courierNetCents(row.feeCents, currency, shopFxRates(), rates(row.createdAt).shippingFeeBps),
        currency,
        /** À montrer à chaque boutique à collecter, pour prouver qui il est. */
        qrPayload: row.checkoutId ? collectPayload(row.checkoutId, courier.id) : null,
        stops: stops.map((stop) => {
          const parcels = row.collectOrders.filter((order) => order.shopId === stop.shopId);
          return {
            ...stop,
            deposit: stop.shopId === lead.shopId,
            parcels: parcels.length,
            ready: parcels.filter((order) => order.parcelLabel?.readyAt).length,
            collected: parcels.filter((order) => order.parcelLabel?.collectedAt).length,
          };
        }),
        canAccept: !row.acceptedAt,
        canRefuse: collected === 0,
      },
    ];
  });

  return {
    missions,
    collects,
    offers: cessions.offers,
    transfers: transfers
      .filter((order) => TRANSFERABLE.has(currentStage(order)))
      .map((order) => ({
        orderId: order.id,
        title: order.product.title,
        shop: order.shop.name,
        from: order.courier?.name ?? "—",
        phone: reachablePhone(order.courier?.phone),
        lat: order.courier?.lastLat ?? null,
        lng: order.courier?.lastLng ?? null,
      })),
  };
}
