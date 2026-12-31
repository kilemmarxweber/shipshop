import {
  CANCEL_REQUEST_STATUS_LABEL,
  SITUATION_TEXT,
  cancelSituation,
  needsRequest,
  type CancelOrderState,
  type CancelRole,
} from "@/lib/cancel-request/rules";
import { settleCancelReturn } from "@/lib/cancel-request/settle";
import { cancelOrderByPlatform } from "@/lib/checkout";
import { confirmReturn } from "@/lib/delivery/service";
import { currentStage } from "@/lib/delivery/stages";
import { assertChipShopOwner } from "@/lib/kyc";
import { parseCurrency } from "@/lib/money";
import { notifyCancelDecision, notifyCancelRequest } from "@/lib/notify/order-notices";
import { CANCEL_REASONS, type CancelReasonCode } from "@/lib/order-cancel";
import {
  decideOrderRefund,
  planOrderRefund,
  sellerCoverage,
  sendOrderRefundNotices,
} from "@/lib/order-refund";
import { refundProductCents, shouldRefundShipping } from "@/lib/platform-fee-math";
import { prisma, withDbRetry } from "@/lib/prisma";
import { canStaffShop } from "@/lib/shop-access";
import type { Prisma } from "@/generated/prisma/client";

export class CancelRequestError extends Error {
  constructor(
    message: string,
    readonly status = 409,
    readonly code?: string,
  ) {
    super(message);
  }
}

const ORDER_SELECT = {
  id: true,
  buyerId: true,
  shopId: true,
  status: true,
  courierId: true,
  courierPickedUpAt: true,
  returnedAt: true,
  deliveryStage: true,
  escrowReleasedAt: true,
  updatedAt: true,
  productCents: true,
  shippingCents: true,
  shippingFeeCents: true,
  shippingFeePending: true,
  product: { select: { title: true, currency: true } },
  shop: { select: { name: true } },
  courier: { select: { userId: true } },
  handover: { select: { shipment: { select: { id: true } } } },
  pickupReceipt: { select: { redeemedAt: true, scannedAt: true } },
  lossClaim: { select: { id: true } },
} satisfies Prisma.OrderSelect;

type CancelOrder = Prisma.OrderGetPayload<{ select: typeof ORDER_SELECT }>;

async function loadOrder(orderId: string) {
  const order = await withDbRetry(() =>
    prisma.order.findUnique({ where: { id: orderId }, select: ORDER_SELECT }),
  );
  if (!order) throw new CancelRequestError("Commande introuvable", 404);
  return order;
}

const stateOf = (order: CancelOrder): CancelOrderState => ({
  status: order.status,
  courierPickedUpAt: order.courierPickedUpAt,
  returnedAt: order.returnedAt,
  escrowReleasedAt: order.escrowReleasedAt,
  receipt: order.pickupReceipt,
  hasLoss: Boolean(order.lossClaim),
});

async function roleFor(userId: string, order: CancelOrder): Promise<CancelRole> {
  if (order.buyerId === userId) return "BUYER";
  if ((await assertChipShopOwner(userId)).isOwner) return "PLATFORM";
  if (await canStaffShop(userId, order.shopId, "orders.cancel")) return "SHOP";
  throw new CancelRequestError("Commande introuvable", 404);
}

const openStatuses = ["PENDING", "APPROVED"];

function latestRequest(orderId: string) {
  return withDbRetry(() =>
    prisma.orderCancelRequest.findFirst({ where: { orderId }, orderBy: { createdAt: "desc" } }),
  );
}

/** Ce que voit l'acheteur ou la boutique sur la commande. */
export async function viewCancelRequest(userId: string, orderId: string) {
  const order = await loadOrder(orderId);
  const role = await roleFor(userId, order);
  const situation = cancelSituation(stateOf(order), role);
  const request = await latestRequest(orderId);
  const open = Boolean(request && openStatuses.includes(request.status));
  return {
    role,
    situation,
    explanation: SITUATION_TEXT[situation],
    canRequest: !open && needsRequest(situation),
    canWithdraw: request?.status === "PENDING" && request.requesterId === userId,
    request: request
      ? {
          id: request.id,
          status: request.status,
          statusLabel: CANCEL_REQUEST_STATUS_LABEL[request.status] ?? request.status,
          reason: request.reason,
          decisionNote: request.decisionNote,
          createdAt: request.createdAt,
        }
      : null,
  };
}

export async function createCancelRequest(input: {
  userId: string;
  orderId: string;
  reason: string;
  code?: CancelReasonCode;
}) {
  const order = await loadOrder(input.orderId);
  const role = await roleFor(input.userId, order);
  const situation = cancelSituation(stateOf(order), role);
  if (situation === "CLOSED" || situation === "LOSS") {
    throw new CancelRequestError(SITUATION_TEXT[situation]);
  }
  // L'équipe peut ouvrir un dossier même quand l'annulation directe est possible.
  if (situation === "DIRECT" && role !== "PLATFORM") {
    throw new CancelRequestError("Cette commande s'annule directement, sans demande.", 409, "DIRECT");
  }
  const asked = await withDbRetry(() =>
    prisma.orderCancelRequest.count({ where: { orderId: order.id, requesterId: input.userId } }),
  );
  if (asked >= 5) {
    throw new CancelRequestError("Trop de demandes sur cette commande : écrivez au support.", 429);
  }
  const reason = input.reason.trim().slice(0, 500);
  let request;
  try {
    request = await prisma.orderCancelRequest.create({
      data: {
        orderId: order.id,
        requesterId: input.userId,
        requesterRole: role,
        reason: input.code ? `${CANCEL_REASONS[input.code].label} : ${reason}` : reason,
        restoreStock: input.code ? CANCEL_REASONS[input.code].restoreStock : true,
      },
    });
  } catch (error) {
    if ((error as { code?: string }).code === "P2002") {
      throw new CancelRequestError("Une demande est déjà en cours pour cette commande.");
    }
    throw error;
  }
  if (role !== "PLATFORM") {
    await notifyCancelRequest(request.id, order.id, request.reason).catch((error) =>
      console.error("[cancel-request] notify", error),
    );
  }
  return request;
}

export async function withdrawCancelRequest(userId: string, orderId: string) {
  const done = await prisma.orderCancelRequest.updateMany({
    where: { orderId, requesterId: userId, status: "PENDING" },
    data: { status: "WITHDRAWN", closedAt: new Date() },
  });
  if (!done.count) throw new CancelRequestError("Aucune demande en attente à retirer.");
}

async function loadRequest(requestId: string) {
  const request = await withDbRetry(() =>
    prisma.orderCancelRequest.findUnique({ where: { id: requestId } }),
  );
  if (!request) throw new CancelRequestError("Demande introuvable", 404);
  return request;
}

/** Montant qui serait rendu au client, selon la situation du moment. */
async function refundPreview(order: CancelOrder) {
  const situation = cancelSituation(stateOf(order), "PLATFORM");
  const base = { situation, explanation: SITUATION_TEXT[situation] };
  if (situation === "DELIVERED") {
    const plan = await planOrderRefund(prisma, order.id);
    const coverage = await sellerCoverage(prisma, plan);
    return {
      ...base,
      currency: plan.currency,
      refundCents: plan.refundCents,
      covered: coverage.covered,
      missingCents: coverage.missingCents,
    };
  }
  const closed = situation === "CLOSED" || situation === "LOSS";
  return {
    ...base,
    currency: parseCurrency(order.product.currency),
    refundCents: closed
      ? 0
      : refundProductCents(order) + (shouldRefundShipping(order) ? order.shippingCents : 0),
    covered: true,
    missingCents: 0,
  };
}

export async function previewCancelRequest(requestId: string) {
  const request = await loadRequest(requestId);
  return refundPreview(await loadOrder(request.orderId));
}

/** Même aperçu depuis une commande, avant qu'une demande n'existe. */
export async function previewOrderCancel(orderId: string) {
  return refundPreview(await loadOrder(orderId));
}

/** Passe la demande à son nouvel état, une seule fois même à deux. */
async function claim(
  tx: Prisma.TransactionClient,
  requestId: string,
  from: string,
  data: Prisma.OrderCancelRequestUpdateManyMutationInput,
) {
  const done = await tx.orderCancelRequest.updateMany({
    where: { id: requestId, status: from },
    data,
  });
  if (done.count !== 1) throw new CancelRequestError("Demande déjà traitée : actualisez.");
}

export async function decideCancelRequest(input: {
  requestId: string;
  actorUserId: string;
  accept: boolean;
  note: string;
  /** Montant montré à la personne qui décide ; refus s'il a changé. */
  expectedRefundCents?: number;
}) {
  const request = await loadRequest(input.requestId);
  if (request.status !== "PENDING") throw new CancelRequestError("Demande déjà traitée : actualisez.");
  const order = await loadOrder(request.orderId);
  if (order.buyerId === input.actorUserId) {
    throw new CancelRequestError(
      "Vous êtes l'acheteur de cette commande : un autre membre de l'équipe doit décider.",
      403,
    );
  }
  const note = input.note.trim().slice(0, 500);
  const now = new Date();
  const decided = { decidedById: input.actorUserId, decidedAt: now, decisionNote: note };
  const tell = (accepted: boolean, courierUserId?: string | null) =>
    notifyCancelDecision({
      requestId: request.id,
      orderId: order.id,
      requesterId: request.requesterId,
      accepted,
      note,
      courierUserId,
    }).catch((error) => console.error("[cancel-request] notify", error));

  if (!input.accept) {
    await prisma.$transaction((tx) =>
      claim(tx, request.id, "PENDING", { ...decided, status: "REJECTED", closedAt: now }),
    );
    await tell(false);
    return { status: "REJECTED" };
  }

  const preview = await refundPreview(order);
  if (input.expectedRefundCents != null && input.expectedRefundCents !== preview.refundCents) {
    throw new CancelRequestError(
      "Le montant à rembourser a changé : rouvrez la demande avant de confirmer.",
      409,
      "AMOUNT_CHANGED",
    );
  }
  const { situation } = preview;
  if (situation === "HANDOVER" || situation === "LOSS") {
    throw new CancelRequestError(SITUATION_TEXT[situation]);
  }

  if (situation === "CLOSED") {
    await prisma.$transaction((tx) =>
      claim(tx, request.id, "PENDING", { ...decided, status: "DONE", closedAt: now }),
    );
    return { status: "DONE" };
  }

  if (situation === "DIRECT") {
    await prisma.$transaction(
      async (tx) => {
        await claim(tx, request.id, "PENDING", { ...decided, status: "DONE", closedAt: now });
        await cancelOrderByPlatform(tx, input.actorUserId, order.id, {
          note: `Annulation acceptée par Kwetu Shop : ${note}`.slice(0, 500),
          restoreStock: request.restoreStock,
        });
      },
      { timeout: 20_000 },
    );
    await tell(true);
    return { status: "DONE" };
  }

  if (situation === "DELIVERED") {
    // Commande remise : même remboursement que « Signaler un souci ».
    const result = await prisma.$transaction(
      async (tx) => {
        await claim(tx, request.id, "PENDING", { ...decided, status: "DONE", closedAt: now });
        const issue = await tx.orderIssue.create({
          data: {
            orderId: order.id,
            buyerId: order.buyerId,
            shopId: order.shopId,
            type: "OTHER",
            description: `Demande d'annulation : ${request.reason}`.slice(0, 1000),
          },
        });
        return decideOrderRefund(tx, {
          issueId: issue.id,
          supportUserId: input.actorUserId,
          note,
          expectedRefundCents: input.expectedRefundCents,
        });
      },
      { timeout: 20_000 },
    );
    await sendOrderRefundNotices(result.notices);
    await tell(true);
    return { status: result.status === "refunded" ? "DONE" : "PENDING_FUNDS" };
  }

  // Colis parti : la course s'arrête, le remboursement attend le retour.
  // Entre villes, les étapes du transporteur restent les siennes.
  const stopRun = Boolean(
    order.courierId &&
      order.courierPickedUpAt &&
      !order.handover?.shipment &&
      currentStage(order) !== "DELIVERY_FAILED",
  );
  await prisma.$transaction(async (tx) => {
    // Verrou de la commande : une remise au même instant attend puis est refusée.
    const locked = await tx.order.updateMany({
      where: { id: order.id, updatedAt: order.updatedAt },
      data: stopRun
        ? { deliveryStage: "DELIVERY_FAILED", deliveryStageAt: now, trackingEndedAt: now }
        : { updatedAt: now },
    });
    if (locked.count !== 1) throw new CancelRequestError("La course a changé : actualisez.");
    await claim(tx, request.id, "PENDING", { ...decided, status: "APPROVED" });
    await tx.deliveryEvent.create({
      data: {
        orderId: order.id,
        status: order.status,
        stage: stopRun ? "DELIVERY_FAILED" : order.deliveryStage,
        fromStage: currentStage(order),
        note: "Annulation acceptée par Kwetu Shop : le colis retourne à la boutique",
        actorUserId: input.actorUserId,
      },
    });
  });
  await tell(true, order.courierPickedUpAt ? order.courier?.userId : null);
  return { status: "APPROVED" };
}

/** Le colis accepté en annulation est revenu : on rembourse. */
export async function confirmParcelBack(requestId: string, actorUserId: string) {
  const request = await loadRequest(requestId);
  if (request.status !== "APPROVED") {
    throw new CancelRequestError("Cette demande n'attend pas de retour.");
  }
  const order = await loadOrder(request.orderId);
  const stillOut = !order.returnedAt;
  if (stillOut && order.courierId && order.courierPickedUpAt && currentStage(order) === "DELIVERY_FAILED") {
    // Chemin normal du retour : il prévient le livreur et la boutique.
    await confirmReturn(actorUserId, order.id);
  } else if (stillOut) {
    const now = new Date();
    await prisma.$transaction(async (tx) => {
      const locked = await tx.order.updateMany({
        where: { id: order.id, updatedAt: order.updatedAt },
        data: { returnedAt: now, ...(order.courierId ? { deliveryStage: "RETURNED", deliveryStageAt: now } : {}) },
      });
      if (locked.count !== 1) throw new CancelRequestError("La commande a changé : actualisez.");
      await tx.deliveryEvent.create({
        data: {
          orderId: order.id,
          status: order.status,
          note: "Retour du colis constaté par Kwetu Shop",
          actorUserId,
        },
      });
    });
  }
  await settleCancelReturn(order.id);
  return { status: "DONE" };
}
