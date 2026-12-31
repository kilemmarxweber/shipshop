/**
 * Moteur de livraison : transitions validées côté serveur, réception GPS,
 * proximité, retards et notifications (via le moteur central `notify`).
 */
import type { Prisma } from "@/generated/prisma/client";
import { assertChipShopOwner } from "@/lib/kyc";
import { notifyOrderEvent } from "@/lib/messaging/notify";
import { enqueueNotificationSafe } from "@/lib/notify/engine";
import {
  notifyDeliveryIncident,
  notifyPartner,
  notifyPlatformParcelIncident,
  notifyReturnStep,
  notifyShopCourierArrived,
  notifySellerSalePaid,
  type PartnerNotice,
} from "@/lib/notify/order-notices";
import { dictionaries } from "@/lib/i18n/dictionaries";
import { normalizeUserLocale } from "@/lib/user-locale";
import type { NotifyPriority } from "@/lib/notify/rules";
import { prisma, withDbRetry } from "@/lib/prisma";
import { recordCourierStep } from "@/lib/shipments/courier-step";
import { lockShipment } from "@/lib/shipments/money";
import { partnerPickup, PICKUP_HANDOVER } from "@/lib/shipments/pickup";
import { assertCanManageShop, canStaffShop } from "@/lib/shop-access";
import { DeliveryError } from "./error";
import { authorizedReturns, RETURN_AUTHORIZED } from "./return-authorization";
import { GPS_LIMITS, metersBetweenPoints, validateGpsPoint, type GpsPoint } from "./gps";
import {
  INCIDENT_LABEL_FR,
  YOUR_SHOP,
  formatDistance,
  formatEta,
  incidentLabel,
  renderDeliveryMessage,
  type DeliveryEventType,
} from "./messages";
import { proximityConfig, proximityDecision } from "./proximity";
import { routeBetween } from "./route";
import {
  COURIER_RULES,
  GPS_ACTIVE_STAGES,
  STAGE_LABEL_FR,
  canMarkNear,
  canTransition,
  currentStage,
  type CourierAction,
  type DeliveryStage,
} from "./stages";

export { DeliveryError };

const ACTIVE_STATUSES = ["ASSIGNED", "FULFILLING", "OUT_FOR_DELIVERY"] as const;

const orderInclude = {
  product: { select: { title: true, images: true } },
  shop: {
    select: {
      id: true,
      name: true,
      ownerUserId: true,
      lat: true,
      lng: true,
      owner: { select: { locale: true } },
    },
  },
  courier: { select: { id: true, name: true, firstName: true, userId: true, lastLat: true, lastLng: true, lastSeenAt: true } },
  buyer: { select: { id: true, locale: true } },
  pickupReceipt: { select: { scannedAt: true, redeemedAt: true } },
  /** Colis venu d'une autre ville : le livreur part du partenaire. */
  handover: PICKUP_HANDOVER,
} satisfies Prisma.OrderInclude;

type DeliveryOrder = Prisma.OrderGetPayload<{ include: typeof orderInclude }>;

async function loadOrder(orderId: string) {
  return withDbRetry(() =>
    prisma.order.findUnique({ where: { id: orderId }, include: orderInclude }),
  );
}

function courierDisplayName(order: DeliveryOrder) {
  return order.courier?.firstName?.trim() || order.courier?.name?.trim() || "Votre livreur";
}

// ─── Notifications ───────────────────────────────────────────────

const PRIORITY: Partial<Record<DeliveryEventType, NotifyPriority>> = {
  DELIVERY_ARRIVED: "critical",
  DELIVERY_DELAYED: "normal",
  DELIVERY_COURIER_AT_STORE: "normal",
};

const EXPIRY_MS: Partial<Record<DeliveryEventType, number>> = {
  DELIVERY_NEAR_DESTINATION: 20 * 60_000,
  DELIVERY_ARRIVED: 30 * 60_000,
  DELIVERY_DELAYED: 30 * 60_000,
  DELIVERY_STARTED: 3 * 3600_000,
};

/**
 * Notifie l'acheteur (et la boutique si utile) d'une étape de livraison.
 * Idempotent : `suffix` distingue plusieurs envois légitimes du même type
 * (seuil de proximité, palier de retard, réassignation).
 */
export async function notifyDelivery(
  orderOrId: DeliveryOrder | string,
  type: DeliveryEventType,
  opts: {
    suffix?: string;
    push?: boolean;
    priority?: NotifyPriority;
    distanceM?: number;
    etaMinutes?: number | null;
    reason?: string;
    /** Code d'incident : le motif est traduit pour chaque destinataire. */
    incidentType?: string;
    notifyShop?: boolean;
  } = {},
) {
  const order = typeof orderOrId === "string" ? await loadOrder(orderOrId) : orderOrId;
  if (!order) return;
  // Textes rendus dans la langue de chaque destinataire (User.locale).
  const varsFor = (locale: string) => ({
    courier: courierDisplayName(order),
    product: order.product.title,
    shop: order.shop.name,
    eta: formatEta(opts.etaMinutes ?? order.etaMinutes, locale),
    distance: opts.distanceM != null ? formatDistance(opts.distanceM, locale) : "",
    reason: opts.incidentType ? incidentLabel(opts.incidentType, locale) : (opts.reason ?? ""),
  });
  const buyerLocale = normalizeUserLocale(order.buyer.locale);
  const message = renderDeliveryMessage(type, varsFor(buyerLocale), buyerLocale);
  const suffix = opts.suffix ? `:${opts.suffix}` : "";
  const href = `/orders/${order.id}`;
  await enqueueNotificationSafe({
    userId: order.buyerId,
    eventType: type,
    category: "delivery",
    priority: opts.priority ?? PRIORITY[type] ?? "high",
    title: message.title,
    body: message.body,
    href,
    data: { orderId: order.id },
    dedupeKey: `dlv:${order.id}:${type}${suffix}`,
    groupKey: `order-${order.id}`,
    expiresInMs: EXPIRY_MS[type],
    push: opts.push ?? true,
  });
  if (opts.notifyShop && order.shop.ownerUserId) {
    const shopLocale = normalizeUserLocale(order.shop.owner?.locale);
    const shopMsg = renderDeliveryMessage(
      type,
      { ...varsFor(shopLocale), shop: YOUR_SHOP[shopLocale] },
      shopLocale,
    );
    await enqueueNotificationSafe({
      userId: order.shop.ownerUserId,
      eventType: type,
      category: "orders",
      priority: "high",
      title: `${shopMsg.title} · ${order.product.title}`.slice(0, 160),
      body: shopMsg.body,
      href: "/shops/orders",
      data: { orderId: order.id },
      dedupeKey: `dlv-shop:${order.id}:${type}${suffix}`,
      groupKey: `order-${order.id}`,
    });
  }
}

/**
 * Nouvelle commande → push au vendeur (propriétaire de la boutique).
 * Idempotent par commande : peut être appelé par chaque route de paiement.
 */
export async function notifyShopNewOrder(orderId: string) {
  const order = await loadOrder(orderId);
  if (!order?.shop.ownerUserId) return;
  if (order.shop.ownerUserId === order.buyerId) return;
  const pickup = order.fulfillmentType === "PICKUP";
  const text = dictionaries[normalizeUserLocale(order.shop.owner?.locale)].push;
  await enqueueNotificationSafe({
    userId: order.shop.ownerUserId,
    eventType: "ORDER_NEW",
    category: "orders",
    priority: "high",
    title: text.newOrderTitle,
    body: `${order.product.title} · ${pickup ? text.newOrderPickup : text.newOrderDelivery}`,
    href: "/shops/orders",
    data: { orderId: order.id },
    dedupeKey: `order-new:${order.id}`,
    groupKey: "shop-orders",
  });
}

/**
 * Pont depuis les clés historiques (`notifyOrderEvent`) : chaque envoi
 * WhatsApp/SMS existant produit aussi la notification push correspondante.
 */
export async function pushForLegacyOrderEvent(orderId: string, eventKey: string) {
  const order = await loadOrder(orderId);
  if (!order) return;
  switch (eventKey) {
    case "COURIER_ASSIGNED":
      return notifyDelivery(order, "DELIVERY_ASSIGNED", { suffix: order.courierId ?? "none" });
    case "OUT_FOR_DELIVERY":
      return notifyDelivery(order, "DELIVERY_STARTED");
    case "COURIER_NEAR_100M":
      return notifyDelivery(order, "DELIVERY_NEAR_DESTINATION", {
        suffix: "100",
        priority: "critical",
        distanceM: 100,
      });
    case "DELIVERED":
      // Le client vient de confirmer lui-même : rien à lui redemander.
      await notifyPartner(order.id, undefined, "PARTNER_DELIVERED");
      return notifySellerSalePaid(order.id);
    case "HANDOVER_SCANNED":
      return notifyDelivery(order, "ORDER_CONFIRM_RECEIPT");
    case "PICKUP_READY":
      return notifyDelivery(order, "ORDER_PICKUP_READY");
    case "PICKED_UP":
      await notifySellerSalePaid(order.id);
      return notifyDelivery(order, "ORDER_PICKED_UP");
    default:
      return;
  }
}

export async function notifyCourierNewJob(orderId: string) {
  const order = await loadOrder(orderId);
  if (!order?.courier) return;
  await notifyPartner(order.id, undefined, "PARTNER_NEW_PARCEL", { suffix: order.courier.id });
  if (!order.courier.userId) return;
  const courierUser = await withDbRetry(() =>
    prisma.user.findUnique({
      where: { id: order.courier!.userId as string },
      select: { locale: true },
    }),
  );
  const msg = renderDeliveryMessage(
    "COURIER_NEW_JOB",
    { shop: partnerPickup(order.handover)?.name ?? order.shop.name, product: order.product.title },
    normalizeUserLocale(courierUser?.locale),
  );
  await enqueueNotificationSafe({
    userId: order.courier.userId,
    eventType: "COURIER_NEW_JOB",
    category: "delivery",
    priority: "high",
    title: msg.title,
    body: msg.body,
    href: "/courier",
    data: { orderId: order.id },
    dedupeKey: `dlv-courier:${order.id}:${order.courier.id}`,
  });
}

// ─── Accès ───────────────────────────────────────────────────────

export type TrackingRole = "buyer" | "courier" | "shop" | "admin";

export async function trackingRole(
  userId: string,
  order: { buyerId: string; shopId: string; courier?: { userId: string | null } | null },
): Promise<TrackingRole | null> {
  if (order.buyerId === userId) return "buyer";
  if (order.courier?.userId && order.courier.userId === userId) return "courier";
  if (await canStaffShop(userId, order.shopId, "orders.read")) return "shop";
  const { isOwner } = await assertChipShopOwner(userId);
  return isOwner ? "admin" : null;
}

export async function courierForUser(userId: string) {
  const courier = await withDbRetry(() =>
    prisma.courier.findUnique({ where: { userId } }),
  );
  if (!courier || courier.archivedAt) {
    throw new DeliveryError("Compte livreur introuvable", 404);
  }
  return courier;
}

// ─── Transitions livreur ─────────────────────────────────────────

export type CourierActionInput = {
  userId: string;
  orderId: string;
  action: CourierAction;
  note?: string | null;
  proofUrl?: string | null;
  incidentType?: string | null;
  lat?: number | null;
  lng?: number | null;
  /** Retrait validé par le scan de l'étiquette colis (route pickup-scan). */
  pickupScan?: { labelId: string; method: "QR" | "CODE"; parcelCode: string };
  /**
   * Livreur sans l'application : la boutique (ou le partenaire) enregistre
   * l'étape après avoir scanné l'étiquette. Posé par le serveur uniquement.
   */
  onBehalfOf?: string;
};

export async function applyCourierAction(input: CourierActionInput) {
  const courier = input.onBehalfOf
    ? await withDbRetry(() =>
        prisma.courier.findUniqueOrThrow({ where: { id: input.onBehalfOf } }),
      )
    : await courierForUser(input.userId);
  const order = await loadOrder(input.orderId);
  if (!order || order.courierId !== courier.id) {
    throw new DeliveryError("Course introuvable", 404);
  }
  if (order.fulfillmentType !== "DELIVERY") {
    throw new DeliveryError("Cette commande n'est pas une livraison", 400);
  }
  if (await withDbRetry(() => prisma.lossClaim.count({ where: { orderId: order.id } }))) {
    throw new DeliveryError("Colis déclaré perdu ou abîmé : la course est close", 409);
  }
  const from = currentStage(order);
  if (!canTransition(from, input.action)) {
    throw new DeliveryError(
      `Action impossible : la course est à l'étape « ${STAGE_LABEL_FR[from]} »`,
      409,
    );
  }
  // Le livreur ne clôt pas seul un retour : il l'annonce, la boutique confirme
  // (elle-même, ou pour un livreur sans l'application en scannant le colis).
  const declaringReturn = input.action === "return" && !input.onBehalfOf;
  if (input.action === "return" && !order.courierPickedUpAt) {
    throw new DeliveryError("Vous n'avez pas ce colis", 409);
  }
  if (declaringReturn && order.returnDeclaredAt) return { stage: from, from };
  const to: DeliveryStage = declaringReturn ? from : COURIER_RULES[input.action].to;
  const shipment = order.handover?.shipment ?? null;
  // Expédition groupée : verrou et historique sont ceux de l'expédition principale.
  const shipmentId = shipment ? (shipment.leadId ?? shipment.id) : null;
  // Aucun colis ne quitte la boutique sans scan de son étiquette (ni par le
  // bouton « Colis récupéré », ni par « Démarrer » sans retrait).
  // Envoi entre villes compris : le livreur la scanne chez le partenaire.
  if (
    !input.pickupScan &&
    (input.action === "pickup" ||
      (input.action === "start" && !order.courierPickedUpAt))
  ) {
    const label = await withDbRetry(() =>
      prisma.parcelLabel.findUnique({
        where: { orderId: order.id },
        select: { scannedAt: true },
      }),
    );
    if (!label?.scannedAt) {
      throw new DeliveryError(
        label
          ? "Scannez l'étiquette du colis à la boutique pour confirmer le retrait"
          : "La boutique doit d'abord préparer l'étiquette du colis, puis vous la scannez",
        409,
        "PARCEL_SCAN_REQUIRED",
      );
    }
  }
  const now = new Date();
  const position =
    input.lat != null && input.lng != null
      ? { lat: input.lat, lng: input.lng }
      : courier.lastLat != null &&
          courier.lastLng != null &&
          courier.lastSeenAt &&
          now.getTime() - courier.lastSeenAt.getTime() < 3 * 60_000
        ? { lat: courier.lastLat, lng: courier.lastLng }
        : null;

  const data: Prisma.OrderUpdateManyMutationInput = {
    deliveryStage: to,
    deliveryStageAt: now,
  };
  let status = order.status;

  switch (input.action) {
    case "accept":
      data.courierAcceptedAt = order.courierAcceptedAt ?? now;
      break;
    case "arrive_store":
      data.courierAcceptedAt = order.courierAcceptedAt ?? now;
      data.courierAtStoreAt = now;
      break;
    case "pickup":
      data.courierPickedUpAt = now;
      if (order.status === "ASSIGNED") status = "FULFILLING";
      break;
    case "start": {
      data.courierPickedUpAt = order.courierPickedUpAt ?? now;
      status = "OUT_FOR_DELIVERY";
      if (position && order.deliveryLat != null && order.deliveryLng != null) {
        const route = await routeBetween(position, {
          lat: order.deliveryLat,
          lng: order.deliveryLng,
        });
        data.etaMinutes = route.etaMinutes;
        data.etaAt = new Date(now.getTime() + route.etaMinutes * 60_000);
        data.courierDistanceKm = Math.round(route.distanceM / 100) / 10;
        data.etaPromisedAt = data.etaAt;
      } else if (order.etaAt) {
        data.etaPromisedAt = order.etaAt;
      }
      break;
    }
    case "arrive": {
      if (order.deliveryLat != null && order.deliveryLng != null) {
        if (!position) {
          throw new DeliveryError(
            "Position GPS récente requise pour confirmer l'arrivée",
            422,
          );
        }
        const distance = metersBetweenPoints(position, {
          lat: order.deliveryLat,
          lng: order.deliveryLng,
        });
        const max = proximityConfig().arriveMaxMeters;
        if (distance > max) {
          throw new DeliveryError(
            `Vous êtes à ${formatDistance(distance)} du client (maximum ${max} m)`,
            422,
          );
        }
      }
      data.courierArrivedAt = now;
      break;
    }
    case "deliver": {
      // Preuve fiable = QR / code de remise scanné (route handover existante).
      const handshake =
        order.status === "AWAITING_CONFIRM" ||
        order.status === "DELIVERED" ||
        Boolean(order.pickupReceipt?.scannedAt);
      if (!handshake) {
        throw new DeliveryError(
          "Scannez d'abord le QR ou saisissez le code de remise du client",
          422,
        );
      }
      data.deliveredAt = now;
      data.trackingEndedAt = now;
      break;
    }
    case "fail": {
      if (!input.incidentType || !INCIDENT_LABEL_FR[input.incidentType]) {
        throw new DeliveryError("Motif d'incident requis", 400);
      }
      data.trackingEndedAt = now;
      break;
    }
    case "return":
      if (declaringReturn) data.returnDeclaredAt = now;
      else data.returnedAt = now;
      data.trackingEndedAt = order.trackingEndedAt ?? now;
      break;
  }
  if (status !== order.status) data.status = status;

  await withDbRetry(() =>
    prisma.$transaction(async (tx) => {
      if (shipmentId) await lockShipment(tx, shipmentId);
      // Verrou optimiste : deux actions simultanées ne peuvent pas passer.
      const updated = await tx.order.updateMany({
        where: { id: order.id, updatedAt: order.updatedAt },
        data,
      });
      if (updated.count !== 1) {
        throw new DeliveryError("La course a changé, réessayez", 409);
      }
      if (input.pickupScan) {
        // Un seul retrait par étiquette, même si deux confirmations se croisent.
        const claimed = await tx.parcelLabel.updateMany({
          where: { id: input.pickupScan.labelId, orderId: order.id, scannedAt: null },
          data: {
            scannedAt: now,
            scannedByCourierId: courier.id,
            scanMethod: input.pickupScan.method,
          },
        });
        if (claimed.count !== 1) {
          throw new DeliveryError("Ce colis a déjà été récupéré", 409, "ALREADY_PICKED_UP");
        }
      }
      await tx.deliveryEvent.create({
        data: {
          orderId: order.id,
          status,
          stage: to,
          fromStage: from,
          note:
            input.note?.slice(0, 500) ||
            (declaringReturn ? "Retour demandé par le livreur, à autoriser par la boutique" : null),
          actorUserId: input.userId,
          lat: position?.lat ?? null,
          lng: position?.lng ?? null,
          meta:
            input.action === "pickup"
              ? {
                  action: input.action,
                  // Traçabilité du retrait : méthode, référence, boutique, livreur.
                  method: input.pickupScan?.method ?? "BUTTON",
                  parcelCode: input.pickupScan?.parcelCode ?? null,
                  shopId: order.shopId,
                  courierId: courier.id,
                  proof: Boolean(input.proofUrl),
                }
              : { action: input.action },
        },
      });
      if (shipmentId && !declaringReturn) {
        await recordCourierStep(tx, {
          shipmentId,
          action: input.action,
          actorUserId: input.userId,
          note: input.incidentType ? INCIDENT_LABEL_FR[input.incidentType] : null,
        });
      }
      if (input.action === "fail") {
        await tx.deliveryIncident.create({
          data: {
            orderId: order.id,
            courierId: courier.id,
            reporterUserId: input.userId,
            type: input.incidentType as string,
            note: input.note?.slice(0, 1000) || null,
            photoUrl: input.proofUrl ?? null,
            lat: position?.lat ?? null,
            lng: position?.lng ?? null,
          },
        });
      }
      if (input.proofUrl && input.action === "pickup") {
        await tx.deliveryProof.create({
          data: {
            orderId: order.id,
            kind: "PICKUP_PHOTO",
            url: input.proofUrl,
            note: input.note?.slice(0, 500) || null,
            lat: position?.lat ?? null,
            lng: position?.lng ?? null,
            createdByUserId: input.userId,
          },
        });
      }
      if (input.proofUrl && input.action === "deliver") {
        await tx.deliveryProof.create({
          data: {
            orderId: order.id,
            kind: "PHOTO",
            url: input.proofUrl,
            note: input.note?.slice(0, 500) || null,
            lat: position?.lat ?? null,
            lng: position?.lng ?? null,
            createdByUserId: input.userId,
          },
        });
      }
    }),
  );

  // Colis revenu : une annulation acceptée par Kwetu Shop rembourse le client.
  if (input.action === "return" && !declaringReturn) {
    const { settleCancelReturn } = await import("@/lib/cancel-request/settle");
    await settleCancelReturn(order.id).catch((error) => console.error("[cancel-request] settle", error));
  }

  // Notifications (après commit)
  const fresh = (await loadOrder(order.id)) ?? order;
  if (declaringReturn) {
    await notifyReturnStep(order.id, "requested", now).catch((error) => console.error("[notify] return", error));
    return { stage: to, from };
  }
  const partnerNotice = PARTNER_STEP[input.action];
  if (partnerNotice) {
    await notifyPartner(order.id, undefined, partnerNotice, {
      incidentType: input.incidentType ?? undefined,
    }).catch((error) => console.error("[notify] partner", error));
  }
  switch (input.action) {
    case "arrive_store":
      await notifyDelivery(fresh, "DELIVERY_COURIER_AT_STORE", { push: false });
      // Colis venu d'une autre ville : le livreur est chez le partenaire.
      if (!partnerPickup(fresh.handover)) {
        await notifyShopCourierArrived(order.id).catch((error) => console.error("[notify] at shop", error));
      }
      break;
    case "pickup":
      await notifyDelivery(fresh, "DELIVERY_PICKED_UP", { notifyShop: true });
      break;
    case "start":
      if (!order.courierPickedUpAt) {
        await notifyDelivery(fresh, "DELIVERY_PICKED_UP", { notifyShop: true, push: false });
      }
      await notifyDelivery(fresh, "DELIVERY_STARTED");
      void notifyOrderEvent(order.id, "OUT_FOR_DELIVERY").catch(console.error);
      break;
    case "arrive":
      await notifyDelivery(fresh, "DELIVERY_ARRIVED");
      break;
    case "fail":
      await notifyDelivery(fresh, "DELIVERY_FAILED", {
        incidentType: input.incidentType as string,
        notifyShop: true,
      });
      await notifyPlatformParcelIncident(order.id, input.incidentType as string).catch((error) =>
        console.error("[notify] incident team", error),
      );
      break;
    case "return": {
      // Relivré puis rapporté une seconde fois : une nouvelle alerte.
      const asked = fresh.returnDeclaredAt ?? now;
      await notifyDelivery(fresh, "DELIVERY_RETURNED", { notifyShop: true, suffix: String(asked.getTime()) });
      await notifyReturnStep(order.id, "confirmed", asked).catch((error) => console.error("[notify] return", error));
      break;
    }
    default:
      break;
  }
  return { stage: to, from };
}

/** Qui reprend le colis, et donc autorise son retour : boutique, Kwetu Shop, ou point de retrait partenaire. */
async function takesBack(userId: string, order: DeliveryOrder) {
  // Comme la remise au livreur : propriétaire ou équipier qui gère les commandes.
  const access = await assertCanManageShop(userId, order.shopId, "orders.manage");
  if (access.ok && access.isPlatform) return true;
  const shipmentId = order.handover?.shipment?.id;
  const companyId = shipmentId
    ? (
        await withDbRetry(() =>
          prisma.shipment.findUnique({
            where: { id: shipmentId },
            select: { partner: { select: { companyId: true } } },
          }),
        )
      )?.partner?.companyId
    : null;
  // Entre villes, la boutique ne peut pas avoir le colis en main : c'est le
  // partenaire de destination qui le reprend.
  if (!companyId) return access.ok;
  return Boolean(
    await withDbRetry(() =>
      prisma.courierCompanyMember.findUnique({
        where: { companyId_userId: { companyId, userId } },
        select: { id: true },
      }),
    ),
  );
}

const keeperName = (order: DeliveryOrder) => (partnerPickup(order.handover) ? "le point de retrait" : "la boutique");

const atCourier = (order: DeliveryOrder) =>
  Boolean(order.courierId && order.courierPickedUpAt && !order.returnedAt) && currentStage(order) === "DELIVERY_FAILED";

/**
 * Un colis collecté ne revient pas librement : après l'échec motivé, le livreur
 * demande, et celui qui reprendra le colis donne son accord.
 */
export async function authorizeReturn(userId: string, orderId: string) {
  const order = await loadOrder(orderId);
  if (!order) throw new DeliveryError("Commande introuvable", 404);
  if (!(await takesBack(userId, order))) throw new DeliveryError("Accès refusé", 403);
  if (!atCourier(order) || !order.returnDeclaredAt) {
    throw new DeliveryError("Aucun retour à autoriser pour ce colis", 409);
  }
  if (await withDbRetry(() => prisma.lossClaim.count({ where: { orderId } }))) {
    throw new DeliveryError("Colis déclaré perdu ou abîmé : la course est close", 409);
  }
  const now = new Date();
  await withDbRetry(() =>
    prisma.$transaction(async (tx) => {
      const locked = await tx.order.updateMany({
        where: { id: orderId, returnDeclaredAt: order.returnDeclaredAt, returnedAt: null },
        data: { updatedAt: now },
      });
      if (locked.count !== 1) throw new DeliveryError("La course a changé, réessayez", 409);
      // Second appui, même au même instant : déjà fait.
      if ((await authorizedReturns([order], tx)).has(orderId)) return;
      await tx.deliveryEvent.create({
        data: {
          orderId,
          status: order.status,
          stage: "DELIVERY_FAILED",
          fromStage: "DELIVERY_FAILED",
          note: `Retour autorisé par ${keeperName(order)}`,
          actorUserId: userId,
          meta: { action: RETURN_AUTHORIZED },
          createdAt: now,
        },
      });
    }),
  );
  await notifyReturnStep(orderId, "authorized", order.returnDeclaredAt).catch((error) =>
    console.error("[notify] return", error),
  );
  return { authorized: true };
}

/**
 * Réception physique d'un colis rapporté : seule la personne qui le reprend la
 * confirme. Avoir le colis en main vaut accord s'il n'a pas été donné avant.
 */
export async function confirmReturn(userId: string, orderId: string) {
  const order = await loadOrder(orderId);
  if (!order) throw new DeliveryError("Commande introuvable", 404);
  if (!(await takesBack(userId, order))) throw new DeliveryError("Accès refusé", 403);
  if (!atCourier(order)) throw new DeliveryError("Aucun retour à confirmer pour ce colis", 409);
  const authorized = (await authorizedReturns([order])).has(order.id);
  return applyCourierAction({
    userId,
    orderId,
    action: "return",
    onBehalfOf: order.courierId!,
    note: `${authorized ? "Colis reçu" : "Retour autorisé et colis reçu"} par ${keeperName(order)}`,
  });
}

/** Étapes suivies par la société partenaire du livreur. */
const PARTNER_STEP: Partial<Record<CourierAction, PartnerNotice>> = {
  pickup: "PARTNER_PICKED_UP",
  start: "PARTNER_IN_TRANSIT",
  fail: "PARTNER_FAILED",
  return: "PARTNER_RETURNED",
};

export async function reportIncident(input: {
  userId: string;
  orderId: string;
  type: string;
  note?: string | null;
  photoUrl?: string | null;
}) {
  const courier = await courierForUser(input.userId);
  const order = await loadOrder(input.orderId);
  // Sa course, ou un colis de sa mission (collecte entre boutiques, transfert attendu).
  const missionIds = order ? [order.missionId, order.collectMissionId].filter((id) => id !== null) : [];
  const onMission =
    order &&
    order.courierId !== courier.id &&
    missionIds.length > 0 &&
    (await withDbRetry(() => prisma.deliveryMission.count({ where: { id: { in: missionIds }, courierId: courier.id } })));
  if (!order || (order.courierId !== courier.id && !onMission)) {
    throw new DeliveryError("Course introuvable", 404);
  }
  if (!INCIDENT_LABEL_FR[input.type]) throw new DeliveryError("Motif inconnu", 400);
  const incident = await withDbRetry(() =>
    prisma.deliveryIncident.create({
      data: {
        orderId: order.id,
        courierId: courier.id,
        reporterUserId: input.userId,
        type: input.type,
        note: input.note?.slice(0, 1000) || null,
        photoUrl: input.photoUrl ?? null,
        lat: courier.lastLat,
        lng: courier.lastLng,
      },
    }),
  );
  await notifyDeliveryIncident(order.id, incident).catch((error) =>
    console.error("[notify] incident", error),
  );
  return incident;
}

// ─── GPS ─────────────────────────────────────────────────────────

const MIN_STORE_INTERVAL_MS = 3000;

export type LocationUpdate = {
  orderId: string;
  stage: DeliveryStage;
  distanceM: number | null;
  etaMinutes: number | null;
  notified: string[];
};

/**
 * Reçoit un ou plusieurs points du téléphone du livreur.
 * Seul le livreur lui-même peut envoyer sa position (corrige l'ancienne
 * faille où un livreur sans compte pouvait être déplacé par n'importe qui).
 */
export async function ingestCourierLocations(input: {
  userId: string;
  courierId: string;
  points: GpsPoint[];
}) {
  const courier = await withDbRetry(() =>
    prisma.courier.findUnique({ where: { id: input.courierId } }),
  );
  if (!courier || courier.archivedAt) throw new DeliveryError("Livreur introuvable", 404);
  if (!courier.userId || courier.userId !== input.userId) {
    throw new DeliveryError("Accès refusé", 403);
  }

  const active = await withDbRetry(() =>
    prisma.order.findMany({
      where: {
        courierId: courier.id,
        fulfillmentType: "DELIVERY",
        status: { in: [...ACTIVE_STATUSES] },
        trackingEndedAt: null,
      },
      include: orderInclude,
      orderBy: { createdAt: "asc" },
    }),
  );
  const tracked = active.filter((o) => GPS_ACTIVE_STAGES.has(currentStage(o)));

  const last = await withDbRetry(() =>
    prisma.deliveryLocation.findFirst({
      where: { courierId: courier.id, rejected: null },
      orderBy: { recordedAt: "desc" },
      select: { lat: true, lng: true, recordedAt: true, receivedAt: true },
    }),
  );
  const now = Date.now();
  const points = [...input.points]
    .sort((a, b) => a.recordedAt - b.recordedAt)
    .slice(-50);
  if (
    points.length === 1 &&
    last &&
    now - last.receivedAt.getTime() < MIN_STORE_INTERVAL_MS
  ) {
    return { tracking: tracked.length > 0, throttled: true, accepted: 0, rejected: 0, updates: [] };
  }

  let previous = last
    ? { lat: last.lat, lng: last.lng, recordedAt: last.recordedAt.getTime() }
    : null;
  let latestUsable: GpsPoint | null = null;
  let latestAccepted: GpsPoint | null = null;
  const rows: Prisma.DeliveryLocationCreateManyInput[] = [];
  const primaryOrderId =
    tracked.find((o) => o.status === "OUT_FOR_DELIVERY")?.id ?? tracked[0]?.id ?? null;
  let accepted = 0;
  let rejected = 0;

  for (const point of points) {
    const verdict = validateGpsPoint(point, previous, now);
    if (tracked.length) {
      rows.push({
        courierId: courier.id,
        orderId: primaryOrderId,
        lat: point.lat,
        lng: point.lng,
        accuracyM: point.accuracyM ?? null,
        speedMps: point.speedMps ?? null,
        heading: point.heading ?? null,
        recordedAt: new Date(Math.min(point.recordedAt, now)),
        rejected: verdict.ok ? null : verdict.reason,
      });
    }
    if (!verdict.ok) {
      rejected += 1;
      continue;
    }
    accepted += 1;
    previous = { lat: point.lat, lng: point.lng, recordedAt: point.recordedAt };
    latestAccepted = point;
    if (verdict.usableForAlerts) latestUsable = point;
  }

  if (rows.length) {
    await withDbRetry(() => prisma.deliveryLocation.createMany({ data: rows }));
  }
  if (latestAccepted) {
    const seenAt = new Date(Math.min(latestAccepted.recordedAt, now));
    if (!courier.lastSeenAt || seenAt > courier.lastSeenAt) {
      await withDbRetry(() =>
        prisma.courier.update({
          where: { id: courier.id },
          data: {
            lat: latestAccepted.lat,
            lng: latestAccepted.lng,
            lastLat: latestAccepted.lat,
            lastLng: latestAccepted.lng,
            lastSeenAt: seenAt,
          },
        }),
      );
    }
  }

  const updates: LocationUpdate[] = [];
  if (latestUsable) {
    for (const order of tracked) {
      updates.push(await evaluateOrderPosition(order, latestUsable));
    }
  }
  return { tracking: tracked.length > 0, throttled: false, accepted, rejected, updates };
}

async function evaluateOrderPosition(
  order: DeliveryOrder,
  point: GpsPoint,
): Promise<LocationUpdate> {
  const stage = currentStage(order);
  const result: LocationUpdate = {
    orderId: order.id,
    stage,
    distanceM: null,
    etaMinutes: null,
    notified: [],
  };
  if (order.deliveryLat == null || order.deliveryLng == null) return result;
  if (!["IN_TRANSIT", "NEAR_DESTINATION", "ARRIVED"].includes(stage)) return result;

  const dest = { lat: order.deliveryLat, lng: order.deliveryLng };
  const distanceM = metersBetweenPoints(point, dest);
  const route = await routeBetween({ lat: point.lat, lng: point.lng }, dest);
  // Très près : la route OSRM peut faire un détour, on garde la distance directe.
  const etaMinutes = distanceM < 300 ? 1 : route.etaMinutes;
  const now = new Date();
  const etaAt = new Date(now.getTime() + etaMinutes * 60_000);
  result.distanceM = Math.round(distanceM);
  result.etaMinutes = etaMinutes;

  await withDbRetry(() =>
    prisma.order.update({
      where: { id: order.id },
      data: {
        courierDistanceKm: Math.round(route.distanceM / 100) / 10,
        etaMinutes,
        etaAt,
      },
    }),
  );

  // Proximité : un seul envoi par seuil grâce à la mise à jour conditionnelle.
  const config = proximityConfig();
  const decision = proximityDecision({
    distanceM,
    accuracyM: point.accuracyM,
    previousLevel: order.proximityLevel,
    config,
  });
  if (decision.crossed != null) {
    const threshold = decision.crossed;
    const becomesNear = threshold <= config.nearStageMeters && canMarkNear(stage);
    const claim = await withDbRetry(() =>
      prisma.order.updateMany({
        where: { id: order.id, proximityLevel: { lt: decision.level } },
        data: {
          proximityLevel: decision.level,
          ...(becomesNear ? { deliveryStage: "NEAR_DESTINATION", deliveryStageAt: now } : {}),
          ...(threshold <= 100 && !order.proximityNotifiedAt
            ? { proximityNotifiedAt: now }
            : {}),
        },
      }),
    );
    if (claim.count === 1) {
      await withDbRetry(() =>
        prisma.deliveryEvent.create({
          data: {
            orderId: order.id,
            status: order.status,
            stage: becomesNear ? "NEAR_DESTINATION" : stage,
            fromStage: stage,
            note: `Livreur à ~${formatDistance(distanceM)} (seuil ${formatDistance(threshold)})`,
            lat: point.lat,
            lng: point.lng,
            meta: { threshold, distanceM: Math.round(distanceM) },
          },
        }),
      );
      await notifyDelivery(order, "DELIVERY_NEAR_DESTINATION", {
        suffix: String(threshold),
        push: config.pushThresholds.has(threshold),
        priority: threshold <= 100 ? "critical" : threshold <= 1000 ? "high" : "normal",
        distanceM,
        etaMinutes,
      });
      if (threshold <= 100) {
        // WhatsApp / SMS historique « livreur à 100 m »
        void notifyOrderEvent(order.id, "COURIER_NEAR_100M").catch(console.error);
      }
      result.notified.push(`near:${threshold}`);
      if (becomesNear) result.stage = "NEAR_DESTINATION";
    }
  }

  // Retard : paliers de 15 min au-delà de l'ETA annoncée, 2 alertes max.
  if (order.etaPromisedAt && order.delayNotifiedCount < 2 && distanceM > 300) {
    const step = order.delayNotifiedCount + 1;
    const late = etaAt.getTime() - order.etaPromisedAt.getTime();
    if (late >= step * 15 * 60_000) {
      const claim = await withDbRetry(() =>
        prisma.order.updateMany({
          where: { id: order.id, delayNotifiedCount: order.delayNotifiedCount },
          data: { delayNotifiedCount: step },
        }),
      );
      if (claim.count === 1) {
        await notifyDelivery(order, "DELIVERY_DELAYED", {
          suffix: String(step),
          etaMinutes,
        });
        result.notified.push(`delay:${step}`);
      }
    }
  }
  return result;
}

// ─── Conservation des données GPS ────────────────────────────────

export function gpsRetentionDays() {
  const days = Number(process.env.DELIVERY_GPS_RETENTION_DAYS);
  return Number.isFinite(days) && days >= 1 ? days : 30;
}

export async function purgeOldLocations() {
  const before = new Date(Date.now() - gpsRetentionDays() * 24 * 3600_000);
  const result = await withDbRetry(() =>
    prisma.deliveryLocation.deleteMany({
      where: {
        receivedAt: { lt: before },
        // Positions d'une commande contestée : gardées tant que la plainte est ouverte.
        OR: [{ orderId: null }, { order: { complaints: { none: { closedAt: null } } } }],
      },
    }),
  );
  return result.count;
}

export { GPS_LIMITS };
