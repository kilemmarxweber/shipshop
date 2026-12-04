/**
 * Vue de suivi d'une livraison, filtrée selon le rôle de l'appelant.
 * La position du livreur n'est exposée que pendant la course active
 * (colis récupéré → arrivé) ; jamais avant, jamais après.
 */
import { prisma, withDbRetry } from "@/lib/prisma";
import { routeBetween } from "./route";
import {
  STAGE_LABEL_FR,
  TRACKED_STAGES,
  currentStage,
  stageRank,
  type DeliveryStage,
} from "./stages";
import type { TrackingRole } from "./service";

/** Au-delà, la position est considérée comme perdue (affichée « signal perdu »). */
const POSITION_STALE_MS = 2 * 60_000;

const TIMELINE: { key: DeliveryStage; label: string }[] = [
  { key: "PENDING", label: "Commande confirmée" },
  { key: "PICKED_UP", label: "Colis récupéré" },
  { key: "IN_TRANSIT", label: "En route" },
  { key: "DELIVERED", label: "Livrée" },
];

export async function loadTrackingOrder(orderId: string) {
  return withDbRetry(() =>
    prisma.order.findUnique({
      where: { id: orderId },
      include: {
        product: { select: { title: true, images: true } },
        shop: { select: { id: true, name: true, slug: true, logoUrl: true, lat: true, lng: true } },
        courier: {
          select: {
            id: true,
            name: true,
            firstName: true,
            phone: true,
            userId: true,
            lastLat: true,
            lastLng: true,
            lastSeenAt: true,
            user: { select: { image: true } },
          },
        },
        deliveryEvents: {
          orderBy: { createdAt: "asc" },
          select: { id: true, status: true, stage: true, note: true, createdAt: true },
        },
        deliveryProofs: {
          orderBy: { createdAt: "desc" },
          select: { id: true, kind: true, url: true, createdAt: true },
          take: 3,
        },
      },
    }),
  );
}

type TrackingOrder = NonNullable<Awaited<ReturnType<typeof loadTrackingOrder>>>;

export async function buildTrackingView(order: TrackingOrder, role: TrackingRole) {
  const stage = currentStage(order);
  const destination =
    order.deliveryLat != null && order.deliveryLng != null
      ? { lat: order.deliveryLat, lng: order.deliveryLng }
      : null;
  const now = Date.now();

  const tracked =
    order.fulfillmentType === "DELIVERY" &&
    TRACKED_STAGES.has(stage) &&
    !order.trackingEndedAt;
  // Le livreur voit toujours sa propre position pendant une course.
  const canSeePosition = tracked || (role === "courier" && !order.trackingEndedAt);

  let position: {
    lat: number;
    lng: number;
    heading: number | null;
    recordedAt: string;
    stale: boolean;
  } | null = null;
  if (canSeePosition && order.courier?.lastLat != null && order.courier.lastLng != null) {
    const last = await withDbRetry(() =>
      prisma.deliveryLocation.findFirst({
        where: { courierId: order.courier?.id, rejected: null },
        orderBy: { recordedAt: "desc" },
        select: { heading: true, recordedAt: true },
      }),
    );
    const seenAt = order.courier.lastSeenAt?.getTime() ?? 0;
    position = {
      lat: order.courier.lastLat,
      lng: order.courier.lastLng,
      heading: last?.heading ?? null,
      recordedAt: new Date(seenAt || now).toISOString(),
      stale: now - seenAt > POSITION_STALE_MS,
    };
  }

  let route: { path: { lat: number; lng: number }[]; distanceM: number; etaMinutes: number; source: string } | null =
    null;
  if (position && destination) {
    const r = await routeBetween(position, destination);
    route = { path: r.path, distanceM: r.distanceM, etaMinutes: r.etaMinutes, source: r.source };
  }

  const rank = stageRank(stage);
  const failed = stage === "DELIVERY_FAILED" || stage === "RETURNED" || stage === "CANCELLED";
  const timeline = TIMELINE.map((step, index) => {
    const stepRank = stageRank(step.key);
    const next = TIMELINE[index + 1];
    const done = !failed && rank >= stepRank;
    const current = !failed && done && (!next || rank < stageRank(next.key));
    return {
      key: step.key,
      label: step.label,
      done,
      current,
      at: timeFor(order, step.key),
    };
  });

  const showPhone =
    !order.trackingEndedAt &&
    stageRank(stage) >= stageRank("ASSIGNED") &&
    stageRank(stage) <= stageRank("ARRIVED");

  return {
    order: {
      id: order.id,
      ref: order.id.slice(-6).toUpperCase(),
      status: order.status,
      fulfillmentType: order.fulfillmentType,
      createdAt: order.createdAt,
      product: { title: order.product.title, image: order.product.images[0] ?? null },
      deliveryAddress: role === "courier" || role === "buyer" || role === "shop" || role === "admin"
        ? order.deliveryAddress
        : null,
    },
    shop: {
      id: order.shop.id,
      name: order.shop.name,
      slug: order.shop.slug,
      logoUrl: order.shop.logoUrl,
      location: { lat: order.shop.lat, lng: order.shop.lng },
    },
    stage,
    stageLabel: STAGE_LABEL_FR[stage],
    live: tracked && Boolean(position) && !position?.stale,
    destination,
    position,
    route,
    distanceM: route?.distanceM ?? (order.courierDistanceKm != null ? Math.round(order.courierDistanceKm * 1000) : null),
    etaMinutes: route?.etaMinutes ?? order.etaMinutes ?? null,
    etaAt: order.etaAt,
    proximityLevel: order.proximityLevel,
    courier: order.courier
      ? {
          name: order.courier.firstName?.trim() || order.courier.name,
          photoUrl: order.courier.user?.image ?? null,
          phone: showPhone ? order.courier.phone : null,
        }
      : null,
    timeline,
    history: order.deliveryEvents.map((event) => ({
      id: event.id,
      stage: event.stage,
      status: event.status,
      label: event.stage && event.stage in STAGE_LABEL_FR
        ? STAGE_LABEL_FR[event.stage as DeliveryStage]
        : null,
      note: event.note,
      at: event.createdAt,
    })),
    proofs: stage === "DELIVERED" || role !== "buyer" ? order.deliveryProofs : [],
  };
}

function timeFor(order: TrackingOrder, key: DeliveryStage) {
  switch (key) {
    case "PENDING":
      return order.paidAt ?? order.createdAt;
    case "PICKED_UP":
      return order.courierPickedUpAt;
    case "IN_TRANSIT":
      return (
        order.deliveryEvents.find((e) => e.stage === "IN_TRANSIT" || e.status === "OUT_FOR_DELIVERY")
          ?.createdAt ?? null
      );
    case "DELIVERED":
      return order.deliveredAt ??
        order.deliveryEvents.find((e) => e.status === "AWAITING_CONFIRM" || e.status === "DELIVERED")
          ?.createdAt ?? null;
    default:
      return null;
  }
}
