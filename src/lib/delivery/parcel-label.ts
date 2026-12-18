/**
 * Étiquette colis et scan de retrait en boutique (ShipDelivery).
 *
 * 1. La boutique prépare le colis et affiche ou imprime l'étiquette
 *    (`prepareParcelLabel`). Le livreur assigné est prévenu une seule fois.
 * 2. Le livreur scanne le QR, ou saisit la référence, puis confirme
 *    (`scanParcel`). Le retrait passe par `applyCourierAction("pickup")` :
 *    même machine d'états, même verrou, mêmes notifications.
 */

import { Prisma } from "@/generated/prisma/client";
import { enqueueNotificationSafe } from "@/lib/notify/engine";
import { prisma, withDbRetry } from "@/lib/prisma";
import { normalizeUserLocale } from "@/lib/user-locale";
import { renderDeliveryMessage } from "./messages";
import {
  newParcelCode,
  newParcelToken,
  parcelQrPayload,
  parseParcelScan,
} from "./parcel";
import { DeliveryError, applyCourierAction, courierForUser } from "./service";
import { canTransition, currentStage, stageRank } from "./stages";

const CANCELLED_STATUSES = new Set(["CANCELLED", "REFUNDED"]);

type LabelRow = {
  token: string;
  code: string;
  readyAt: Date | null;
  scannedAt: Date | null;
  scanMethod: string | null;
  createdAt: Date;
};

/** Vue boutique : le jeton n'y figure que sous forme de contenu du QR. */
export function staffLabelView(label: LabelRow) {
  return {
    code: label.code,
    qrPayload: parcelQrPayload(label.token),
    readyAt: label.readyAt,
    scannedAt: label.scannedAt,
    scanMethod: label.scanMethod,
    createdAt: label.createdAt,
  };
}

const orderForLabel = {
  id: true,
  status: true,
  fulfillmentType: true,
  deliveryStage: true,
  courierId: true,
  shopId: true,
  courierPickedUpAt: true,
  parcelLabel: true,
} satisfies Prisma.OrderSelect;

type OrderForLabel = Prisma.OrderGetPayload<{ select: typeof orderForLabel }>;

/** Peut-on (encore) préparer une étiquette pour cette commande ? */
export function labelBlocker(order: Omit<OrderForLabel, "parcelLabel">) {
  if (order.fulfillmentType !== "DELIVERY") {
    return { code: "NOT_DELIVERY", message: "Cette commande n'est pas une livraison" };
  }
  const stage = currentStage(order);
  if (CANCELLED_STATUSES.has(order.status) || stage === "CANCELLED") {
    return { code: "ORDER_CANCELLED", message: "Commande annulée" };
  }
  if (order.courierPickedUpAt || stageRank(stage) >= stageRank("PICKED_UP")) {
    return { code: "ALREADY_PICKED_UP", message: "Le colis a déjà été récupéré" };
  }
  return null;
}

export async function loadOrderForLabel(orderId: string) {
  return withDbRetry(() =>
    prisma.order.findUnique({ where: { id: orderId }, select: orderForLabel }),
  );
}

/**
 * Crée l'étiquette si besoin et marque le colis prêt. Idempotent : un second
 * appel renvoie la même étiquette, sans nouvelle notification.
 */
export async function prepareParcelLabel(input: {
  order: OrderForLabel;
  userId: string;
  ready: boolean;
}) {
  const { order } = input;
  let label = order.parcelLabel;
  if (!label) {
    const blocker = labelBlocker(order);
    if (blocker) throw new DeliveryError(blocker.message, 409, blocker.code);
    for (let attempt = 0; attempt < 4 && !label; attempt += 1) {
      try {
        label = await withDbRetry(() =>
          prisma.parcelLabel.create({
            data: {
              orderId: order.id,
              token: newParcelToken(),
              code: newParcelCode(),
              readyByUserId: input.userId,
              readyAt: input.ready ? new Date() : null,
            },
          }),
        );
      } catch (error) {
        if (
          !(error instanceof Prisma.PrismaClientKnownRequestError) ||
          error.code !== "P2002"
        ) {
          throw error;
        }
        // Collision de code (rare) ou création concurrente de la même étiquette.
        label = await prisma.parcelLabel.findUnique({ where: { orderId: order.id } });
      }
    }
    if (!label) throw new DeliveryError("Étiquette impossible à créer, réessayez", 503);
    if (label.readyAt) await notifyCourierParcelReady(order.id);
    return label;
  }
  if (input.ready && !label.readyAt && !label.scannedAt) {
    const blocker = labelBlocker(order);
    if (blocker) throw new DeliveryError(blocker.message, 409, blocker.code);
    const now = new Date();
    const marked = await withDbRetry(() =>
      prisma.parcelLabel.updateMany({
        where: { id: label!.id, readyAt: null },
        data: { readyAt: now, readyByUserId: input.userId },
      }),
    );
    label = { ...label, readyAt: now, readyByUserId: input.userId };
    if (marked.count === 1) await notifyCourierParcelReady(order.id);
  }
  return label;
}

async function notifyCourierParcelReady(orderId: string) {
  const order = await withDbRetry(() =>
    prisma.order.findUnique({
      where: { id: orderId },
      select: {
        id: true,
        product: { select: { title: true } },
        shop: { select: { name: true } },
        courier: { select: { id: true, userId: true, user: { select: { locale: true } } } },
      },
    }),
  );
  const courierUserId = order?.courier?.userId;
  if (!order || !courierUserId) return;
  const msg = renderDeliveryMessage(
    "COURIER_PARCEL_READY",
    { shop: order.shop.name, product: order.product.title },
    normalizeUserLocale(order.courier?.user?.locale),
  );
  await enqueueNotificationSafe({
    userId: courierUserId,
    eventType: "COURIER_PARCEL_READY",
    category: "delivery",
    priority: "high",
    title: msg.title,
    body: msg.body,
    href: "/courier",
    data: { orderId: order.id },
    dedupeKey: `dlv-courier:${order.id}:parcel-ready:${order.courier?.id}`,
  });
}

// ─── Scan livreur ────────────────────────────────────────────────

export type ScanSummary = {
  orderId: string;
  reference: string;
  parcelCode: string;
  shopName: string;
  product: { title: string; image: string | null };
  quantity: number;
  destination: string | null;
  buyerFirstName: string | null;
};

/**
 * Vérifie un scan du livreur, puis (confirm) enregistre le retrait.
 * Ordre des refus : format, inconnu, autre livreur, annulée, déjà récupéré,
 * pas prêt, étape incompatible.
 */
export async function scanParcel(input: {
  userId: string;
  scan: string;
  confirm: boolean;
  proofUrl?: string | null;
  note?: string | null;
  lat?: number | null;
  lng?: number | null;
}) {
  const parsed = parseParcelScan(input.scan);
  if (!parsed) {
    throw new DeliveryError("Code colis invalide", 400, "PARCEL_INVALID");
  }
  if (parsed.kind === "handover") {
    throw new DeliveryError(
      "C'est le QR de remise du client. Scannez l'étiquette collée sur le colis.",
      400,
      "WRONG_QR",
    );
  }
  const courier = await courierForUser(input.userId);
  const label = await withDbRetry(() =>
    prisma.parcelLabel.findUnique({
      where: parsed.kind === "token" ? { token: parsed.token } : { code: parsed.code },
      include: {
        order: {
          select: {
            id: true,
            status: true,
            fulfillmentType: true,
            deliveryStage: true,
            courierId: true,
            shopId: true,
            quantity: true,
            deliveryCommune: true,
            deliveryQuartier: true,
            deliveryCity: true,
            product: { select: { title: true, images: true } },
            shop: { select: { name: true } },
            buyer: { select: { name: true } },
          },
        },
      },
    }),
  );
  if (!label) {
    throw new DeliveryError("Colis inconnu", 404, "PARCEL_UNKNOWN");
  }
  const { order } = label;
  // Rien sur la commande d'un autre livreur : ni produit, ni adresse.
  if (order.courierId !== courier.id) {
    throw new DeliveryError(
      "Ce colis n'est pas attribué à votre course",
      403,
      "NOT_YOUR_PARCEL",
    );
  }
  const stage = currentStage(order);
  if (CANCELLED_STATUSES.has(order.status) || stage === "CANCELLED") {
    throw new DeliveryError("Commande annulée : ne prenez pas ce colis", 409, "ORDER_CANCELLED");
  }
  if (label.scannedAt || stageRank(stage) >= stageRank("PICKED_UP")) {
    throw new DeliveryError("Ce colis a déjà été récupéré", 409, "ALREADY_PICKED_UP", {
      byYou: label.scannedByCourierId === courier.id || !label.scannedByCourierId,
      orderId: order.id,
    });
  }
  if (!label.readyAt) {
    throw new DeliveryError(
      "La boutique n'a pas encore indiqué que le colis est prêt",
      409,
      "NOT_READY",
    );
  }
  if (order.fulfillmentType !== "DELIVERY" || !canTransition(stage, "pickup")) {
    throw new DeliveryError("Retrait impossible à cette étape", 409, "WRONG_STAGE");
  }

  const summary: ScanSummary = {
    orderId: order.id,
    reference: order.id.slice(-8).toUpperCase(),
    parcelCode: label.code,
    shopName: order.shop.name,
    product: { title: order.product.title, image: order.product.images[0] ?? null },
    quantity: order.quantity,
    destination:
      [order.deliveryQuartier, order.deliveryCommune, order.deliveryCity]
        .map((part) => part?.trim())
        .filter(Boolean)
        .join(", ") || null,
    buyerFirstName: order.buyer.name?.trim().split(/\s+/)[0] ?? null,
  };
  if (!input.confirm) return { step: "verify" as const, parcel: summary };

  try {
    const result = await applyCourierAction({
      userId: input.userId,
      orderId: order.id,
      action: "pickup",
      note: input.note,
      proofUrl: input.proofUrl,
      lat: input.lat,
      lng: input.lng,
      pickupScan: {
        labelId: label.id,
        method: parsed.kind === "token" ? "QR" : "CODE",
        parcelCode: label.code,
      },
    });
    return { step: "confirmed" as const, parcel: summary, ...result };
  } catch (error) {
    // Deux confirmations croisées (double tap, réseau relancé) : la seconde
    // perd le verrou. Si la première a enregistré ce livreur, c'est un succès.
    if (error instanceof DeliveryError && error.status === 409 && !error.code) {
      const fresh = await withDbRetry(() =>
        prisma.parcelLabel.findUnique({
          where: { id: label.id },
          select: { scannedByCourierId: true },
        }),
      );
      if (fresh?.scannedByCourierId === courier.id) {
        throw new DeliveryError("Ce colis a déjà été récupéré", 409, "ALREADY_PICKED_UP", {
          byYou: true,
          orderId: order.id,
        });
      }
    }
    throw error;
  }
}
