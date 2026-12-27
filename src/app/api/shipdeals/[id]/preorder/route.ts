/**
 * ShipDeal 2.0 — actions sur une précommande payée.
 *
 * POST { action, ... }
 * - acheteur : pickup, delivery, accept_fee, withdraw_delivery, request_cancel
 * - vendeur  : quote, ready, unready, resolve_cancel, cancel, unavailable
 *
 * Les notifications partent après validation de la transaction.
 */
import { withWalletPin } from "@/lib/security/wallet-pin/guard";
import { refusePendingPasswordChange } from "@/lib/security/money-access";
import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma, withDbRetry } from "@/lib/prisma";
import { getSession } from "@/lib/session";
import { dealInclude, serializeShipDeal } from "@/lib/shipdeal";
import { assertCanManageShop } from "@/lib/shop-access";
import {
  forbidden,
  preorderErrorResponse,
  readJson,
  unauthorized,
} from "@/lib/shipdeal-preorder/http";
import { sendPreorderNotices, type PreorderNotice } from "@/lib/shipdeal-preorder/notify";
import {
  acceptDeliveryFee,
  cancelPreorderBySeller,
  choosePickup,
  markReady,
  quoteDelivery,
  requestCancel,
  requestDelivery,
  resolveCancelRequest,
  unmarkReady,
  withdrawDelivery,
} from "@/lib/shipdeal-preorder/service";
import { refuseWorkAccountPurchase } from "@/lib/work-account";

const phone = z.string().trim().min(6).max(30);
const reason = z.string().trim().min(3).max(500);
const optText = z.string().trim().max(120).optional().nullable();

const schema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("pickup"), contactPhone: phone }),
  z.object({
    action: z.literal("delivery"),
    contactPhone: phone,
    address: z.object({
      city: z.string().trim().min(2).max(80),
      commune: optText,
      quartier: optText,
      avenue: optText,
      parcelle: optText,
      lat: z.number().min(-90).max(90).optional().nullable(),
      lng: z.number().min(-180).max(180).optional().nullable(),
    }),
  }),
  z.object({
    action: z.literal("accept_fee"),
    fulfillmentId: z.string().min(1).max(64),
    expectedFeeCents: z.number().int().min(0),
  }),
  z.object({ action: z.literal("withdraw_delivery") }),
  z.object({ action: z.literal("request_cancel"), reason }),
  z.object({
    action: z.literal("quote"),
    feeCents: z.number().int().min(0).max(100_000_000),
  }),
  z.object({ action: z.literal("ready") }),
  z.object({ action: z.literal("unready"), reason }),
  z.object({
    action: z.literal("resolve_cancel"),
    accept: z.boolean(),
    note: z.string().trim().max(500).optional().nullable(),
  }),
  z.object({ action: z.literal("cancel"), reason }),
  z.object({ action: z.literal("unavailable"), reason }),
]);

type Body = z.infer<typeof schema>;

const BUYER_ACTIONS = new Set<Body["action"]>([
  "pickup",
  "delivery",
  "accept_fee",
  "withdraw_delivery",
  "request_cancel",
]);

type Followup = { orderId: string; type: "PICKUP" | "DELIVERY"; courierAssigned: boolean };

async function handlePOST(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await getSession();
  if (!session) return unauthorized();
  const pending = await refusePendingPasswordChange(session.user.id);
  if (pending) return pending;
  const userId = session.user.id;
  const refused = await refuseWorkAccountPurchase(userId);
  if (refused) return refused;
  const { id } = await params;

  const body = await readJson(req, schema);
  if (!body.ok) return body.response;
  const input = body.data;

  const head = await withDbRetry(() =>
    prisma.shipDeal.findUnique({
      where: { id },
      select: { id: true, shopId: true, buyerUserId: true, mode: true },
    }),
  );
  if (!head) {
    return NextResponse.json({ error: "Offre introuvable" }, { status: 404 });
  }
  if (head.mode !== "PREORDER") {
    return NextResponse.json(
      { error: "Cette offre n'est pas une précommande", code: "NOT_PREORDER" },
      { status: 409 },
    );
  }
  if (BUYER_ACTIONS.has(input.action)) {
    if (head.buyerUserId !== userId) return forbidden();
  } else {
    const access = await assertCanManageShop(userId, head.shopId);
    if (!access.ok) return forbidden(access.status);
  }

  try {
    const result = await withDbRetry(() =>
      prisma.$transaction(
        async (tx): Promise<{
          notices: PreorderNotice[];
          extra?: Record<string, unknown>;
          followup?: Followup;
        }> => {
          switch (input.action) {
            case "pickup": {
              const r = await choosePickup(tx, {
                dealId: id,
                buyerId: userId,
                contactPhone: input.contactPhone,
              });
              return {
                notices: r.notices,
                extra: { orderId: r.orderId, replayed: r.replayed },
                followup: r.replayed
                  ? undefined
                  : { orderId: r.orderId, type: "PICKUP", courierAssigned: false },
              };
            }
            case "delivery": {
              const r = await requestDelivery(tx, {
                dealId: id,
                buyerId: userId,
                address: input.address,
                contactPhone: input.contactPhone,
              });
              return { notices: r.notices, extra: { fulfillmentId: r.fulfillmentId } };
            }
            case "accept_fee": {
              const r = await acceptDeliveryFee(tx, {
                dealId: id,
                buyerId: userId,
                fulfillmentId: input.fulfillmentId,
                expectedFeeCents: input.expectedFeeCents,
              });
              return {
                notices: r.notices,
                extra: {
                  orderId: r.orderId,
                  balanceCents: r.balanceCents,
                  replayed: r.replayed,
                },
                followup: r.replayed
                  ? undefined
                  : {
                      orderId: r.orderId,
                      type: "DELIVERY",
                      courierAssigned: r.courierAssigned,
                    },
              };
            }
            case "withdraw_delivery":
              return withdrawDelivery(tx, { dealId: id, buyerId: userId });
            case "request_cancel":
              return requestCancel(tx, { dealId: id, buyerId: userId, reason: input.reason });
            case "quote": {
              const r = await quoteDelivery(tx, {
                dealId: id,
                actorUserId: userId,
                feeCents: input.feeCents,
              });
              return { notices: r.notices, extra: { fulfillmentId: r.fulfillmentId } };
            }
            case "ready": {
              const r = await markReady(tx, {
                dealIds: [id],
                shopIds: [head.shopId],
                actorUserId: userId,
              });
              if (r.ready.length === 0) {
                const why = r.skipped[0]?.code ?? "NOT_READY";
                throw Object.assign(
                  new Error("Ce colis ne peut pas encore être déclaré prêt"),
                  { code: why, status: 409 },
                );
              }
              return { notices: r.notices };
            }
            case "unready":
              await unmarkReady(tx, { dealId: id, actorUserId: userId, reason: input.reason });
              return { notices: [] };
            case "resolve_cancel": {
              const r = await resolveCancelRequest(tx, {
                dealId: id,
                actorUserId: userId,
                accept: input.accept,
                note: input.note,
              });
              return {
                notices: r.notices,
                extra: { refundCents: r.refundCents, refundDue: refundDueJson(r.refundDue) },
              };
            }
            case "cancel":
            case "unavailable": {
              const r = await cancelPreorderBySeller(tx, {
                dealId: id,
                actorUserId: userId,
                reason: input.reason,
                unavailable: input.action === "unavailable",
              });
              return {
                notices: r.notices,
                extra: { refundCents: r.refundCents, refundDue: refundDueJson(r.refundDue) },
              };
            }
          }
        },
        { timeout: 20_000 },
      ),
    );

    await sendPreorderNotices(result.notices);
    if (result.followup) void notifyHandoverOrder(result.followup);

    const deal = await withDbRetry(() =>
      prisma.shipDeal.findUniqueOrThrow({ where: { id }, include: dealInclude() }),
    );
    return NextResponse.json({ deal: serializeShipDeal(deal), ...result.extra });
  } catch (error) {
    return preorderErrorResponse(error, input.action, "Action impossible");
  }
}

/** Remboursement en attente : l'avance doit revenir avant `deadline`. */
function refundDueJson(due: { missingCents: number; deadline: Date } | null) {
  return due ? { missingCents: due.missingCents, deadline: due.deadline.toISOString() } : null;
}

/** Commande de remise créée : mêmes avis que le circuit commande existant. */
async function notifyHandoverOrder(followup: Followup) {
  try {
    const { notifyCourierJob, notifyOrderEvent } = await import("@/lib/messaging/notify");
    if (followup.type === "PICKUP") {
      await notifyOrderEvent(followup.orderId, "PICKUP_READY");
      return;
    }
    const { notifyShopNewOrder } = await import("@/lib/delivery/service");
    await Promise.allSettled([
      notifyShopNewOrder(followup.orderId),
      ...(followup.courierAssigned
        ? [
            notifyOrderEvent(followup.orderId, "COURIER_ASSIGNED"),
            notifyCourierJob(followup.orderId),
          ]
        : []),
    ]);
  } catch (error) {
    console.error("[shipdeal-preorder] handover notify", error);
  }
}

export const POST = withWalletPin(["preorder.fee", "preorder.refund"], handlePOST);
