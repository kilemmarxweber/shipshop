/**
 * Vue de suivi d'une livraison, filtrée selon le rôle de l'appelant.
 * La position du livreur n'est exposée que pendant la course active
 * (colis récupéré → arrivé) ; jamais avant, jamais après.
 */
import { mediaCoverUrl } from "@/lib/media";
import { prisma, withDbRetry } from "@/lib/prisma";
import { partnerPickup, PICKUP_HANDOVER } from "@/lib/shipments/pickup";
import { STATUS_NOTE_FR, buyerNote, cleanEventNote } from "./event-note";
import { lossViews } from "./loss-status";
import { routeBetween } from "./route";
import {
  STAGE_LABEL_FR,
  TRACKED_STAGES,
  currentStage,
  stageLabel,
  stageRank,
  type DeliveryStage,
} from "./stages";
import type { TrackingRole } from "./service";

/** Au-delà, la position est considérée comme perdue (affichée « signal perdu »). */
const POSITION_STALE_MS = 2 * 60_000;

/**
 * Avant la récupération du colis, l'heure d'arrivée passe par la boutique :
 * livreur → boutique, remise du colis, puis boutique → client.
 */
const PRE_PICKUP: ReadonlySet<DeliveryStage> = new Set([
  "PENDING",
  "ASSIGNED",
  "COURIER_ARRIVING_AT_STORE",
]);
/** Aucun livreur encore : temps habituel pour qu'un livreur accepte et arrive. */
const SEARCH_ALLOWANCE_MIN = 20;
/** Livreur attribué mais sans position récente. */
const PICKUP_ALLOWANCE_MIN = 15;
/** Remise du colis à la boutique. */
const HANDOVER_MIN = 5;
/** Position du livreur utilisable pour le trajet vers la boutique. */
const COURIER_FRESH_MS = 10 * 60_000;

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
        handover: PICKUP_HANDOVER,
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
  /** Colis venu d'une autre ville : le livreur part du partenaire, pas de la boutique. */
  const pickup = partnerPickup(order.handover);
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

  // Avant la récupération : estimation recalculée à chaque lecture (elle
  // descend avec le temps), et jamais « livreur → client » en ligne droite.
  let plan: { etaMinutes: number; distanceM: number; source: string } | null = null;
  if (
    !route &&
    destination &&
    order.fulfillmentType === "DELIVERY" &&
    PRE_PICKUP.has(stage) &&
    !order.trackingEndedAt
  ) {
    const shopAt = pickup ?? order.shop;
    const toBuyer = await routeBetween(shopAt, destination);
    const courier = order.courier;
    const courierAt =
      stage !== "PENDING" &&
      courier?.lastLat != null &&
      courier.lastLng != null &&
      courier.lastSeenAt != null &&
      now - courier.lastSeenAt.getTime() < COURIER_FRESH_MS
        ? { lat: courier.lastLat, lng: courier.lastLng }
        : null;
    const toShop = courierAt
      ? (await routeBetween(courierAt, shopAt)).etaMinutes
      : stage === "PENDING"
        ? SEARCH_ALLOWANCE_MIN
        : PICKUP_ALLOWANCE_MIN;
    plan = {
      etaMinutes: toShop + HANDOVER_MIN + toBuyer.etaMinutes,
      distanceM: toBuyer.distanceM,
      source: toBuyer.source,
    };
  }
  const etaMinutes = route?.etaMinutes ?? plan?.etaMinutes ?? order.etaMinutes ?? null;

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
      product: { title: order.product.title, image: mediaCoverUrl(order.product.images) },
      deliveryAddress: role === "courier" || role === "buyer" || role === "shop" || role === "admin"
        ? order.deliveryAddress
        : null,
    },
    shop: {
      id: order.shop.id,
      name: order.shop.name,
      slug: order.shop.slug,
      logoUrl: order.shop.logoUrl,
      location: pickup ? { lat: pickup.lat, lng: pickup.lng } : { lat: order.shop.lat, lng: order.shop.lng },
    },
    stage,
    /** Qui regarde : l'acheteur peut écrire au livreur. */
    viewer: role,
    stageLabel: stageLabel(stage, Boolean(pickup)),
    /** Colis déclaré perdu ou abîmé : la course est close. */
    loss:
      order.courierPickedUpAt && role !== "courier"
        ? ((await lossViews([order.id], role === "buyer" ? "BUYER" : "SHOP")).get(order.id) ?? null)
        : null,
    live: tracked && Boolean(position) && !position?.stale,
    destination,
    position,
    route,
    // Jamais `courierDistanceKm` : avant le départ, c'est le trajet du livreur
    // depuis chez lui, pas la distance entre la boutique et le client.
    distanceM: route?.distanceM ?? plan?.distanceM ?? null,
    /** road : par la route ; straight : à vol d'oiseau (service d'itinéraire muet). */
    distanceKind: (route ?? plan)?.source === "osrm" ? ("road" as const) : ("straight" as const),
    etaMinutes,
    etaAt: plan || route ? new Date(now + (etaMinutes ?? 0) * 60_000) : order.etaAt,
    /** live : position GPS du livreur ; plan : estimation avant récupération. */
    etaKind: route ? ("live" as const) : plan ? ("plan" as const) : null,
    proximityLevel: order.proximityLevel,
    courier: order.courier
      ? {
          name: order.courier.firstName?.trim() || order.courier.name,
          photoUrl: order.courier.user?.image ?? null,
          phone: showPhone ? order.courier.phone : null,
          /** Le livreur a l'app : l'acheteur peut lui écrire dans Kuetu Shop. */
          inApp: Boolean(order.courier.userId),
        }
      : null,
    timeline,
    history: order.deliveryEvents.map((event) => ({
      id: event.id,
      stage: event.stage,
      status: event.status,
      label: event.stage && event.stage in STAGE_LABEL_FR
        ? stageLabel(event.stage as DeliveryStage, Boolean(pickup))
        : event.note
          ? null
          : (STATUS_NOTE_FR[event.status] ?? "Commande mise à jour"),
      note: event.note && (role === "buyer" ? buyerNote : cleanEventNote)(event.note),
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
