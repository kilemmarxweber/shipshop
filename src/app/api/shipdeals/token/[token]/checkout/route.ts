import { withWalletPin } from "@/lib/security/wallet-pin/guard";
import { refusePendingPasswordChange } from "@/lib/security/money-access";
import { isInsufficientFunds } from "@/lib/checkout";
import { formatMoney, parseCurrency } from "@/lib/money";
import {
    beginIdempotentInTx,
    completeIdempotentInTx,
    isUniqueConflict,
    snapshotJson,
} from "@/lib/payments/idempotent-op";
import { idempotencyFrom, parseIdempotencyKey } from "@/lib/payments/ledger";
import { prisma, withDbRetry } from "@/lib/prisma";
import { getOrCreateWallet, getSession } from "@/lib/session";
import {
    checkoutShipDeal,
    isShipDealError,
    notifyShipDealParties,
    recordFailedShipDealPayment,
    serializeShipDeal,
} from "@/lib/shipdeal";
import {
    sendPreorderNotices,
    type PreorderNotice,
} from "@/lib/shipdeal-preorder/notify";
import { NextResponse } from "next/server";
import { z } from "zod";
import { refuseWorkAccountPurchase } from "@/lib/work-account";

const coord = z
  .union([z.number(), z.null()])
  .optional()
  .transform((value) =>
    typeof value === "number" && Number.isFinite(value) ? value : null,
  );

const schema = z.object({
  // Précommande : ignoré (retrait ou livraison choisi quand le colis est prêt)
  fulfillmentType: z.enum(["PICKUP", "DELIVERY"]).optional().default("PICKUP"),
  deliveryCity: z.string().max(80).optional().nullable(),
  deliveryAddress: z.string().max(400).optional().nullable(),
  deliveryCommune: z.string().max(120).optional().nullable(),
  deliveryQuartier: z.string().max(120).optional().nullable(),
  deliveryAvenue: z.string().max(120).optional().nullable(),
  deliveryParcelle: z.string().max(40).optional().nullable(),
  deliveryLat: coord,
  deliveryLng: coord,
  contactPhone: z
    .string()
    .trim()
    .min(8)
    .max(24)
    .regex(/^\+?[0-9]{8,20}$/, "Téléphone de contact invalide"),
  idempotencyKey: z.string().min(8).max(128).optional(),
});

async function handlePOST(
  req: Request,
  { params }: { params: Promise<{ token: string }> },
) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }
  const pending = await refusePendingPasswordChange(session.user.id);
  if (pending) return pending;
  const refused = await refuseWorkAccountPurchase(session.user.id);
  if (refused) return refused;

  const { token } = await params;
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "JSON invalide" }, { status: 400 });
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Données invalides" }, { status: 400 });
  }
  const input = parsed.data;
  if (input.fulfillmentType === "DELIVERY" && !input.deliveryCity?.trim()) {
    return NextResponse.json(
      { error: "Ville de livraison obligatoire" },
      { status: 400 },
    );
  }

  const key = idempotencyFrom(req, input.idempotencyKey);
  const clientKey = parseIdempotencyKey(key);
  await getOrCreateWallet(session.user.id);

  let preorderNotices: PreorderNotice[] = [];
  try {
    const payload = await withDbRetry(() =>
      prisma.$transaction(async (tx) => {
        const began = await beginIdempotentInTx(tx, {
          userId: session.user.id,
          scope: "CHECKOUT",
          key: clientKey,
          requestHash: `shipdeal:${token}:${input.fulfillmentType}`,
          allowHashMismatch: true,
        });
        if (began.replayed && began.replay.response) {
          return began.replay.response as Record<string, unknown>;
        }

        const result = await checkoutShipDeal(tx, {
          token,
          buyerId: session.user.id,
          fulfillmentType: input.fulfillmentType,
          deliveryCity: input.deliveryCity,
          deliveryAddress: input.deliveryAddress,
          deliveryCommune: input.deliveryCommune,
          deliveryQuartier: input.deliveryQuartier,
          deliveryAvenue: input.deliveryAvenue,
          deliveryParcelle: input.deliveryParcelle,
          deliveryLat: input.deliveryLat,
          deliveryLng: input.deliveryLng,
          contactPhone: input.contactPhone,
        });

        preorderNotices = result.notices;
        const response = {
          ok: true,
          // précommande : pas encore de commande (créée au retrait / à la livraison)
          orderId: result.order?.id ?? null,
          handoverId: result.handover?.id ?? null,
          preorder: result.deal.mode === "PREORDER",
          deal: serializeShipDeal(result.deal),
          balanceCents: result.balanceCents,
        };
        await completeIdempotentInTx(tx, {
          userId: session.user.id,
          scope: "CHECKOUT",
          key: clientKey,
          httpStatus: 201,
          response: snapshotJson(response),
        });
        return response;
      }),
    );

    const orderId =
      typeof payload.orderId === "string" ? payload.orderId : null;
    const deal = payload.deal as
      | ReturnType<typeof serializeShipDeal>
      | undefined;
    if (deal?.mode === "PREORDER") {
      await sendPreorderNotices(preorderNotices);
    } else if (deal) {
      await notifyShipDealParties({
        buyerUserId: deal.buyerUserId,
        sellerUserId: deal.sellerUserId,
        text: {
          title: "shipdealPaidTitle",
          body: "shipdealPaidBody",
          vars: { money: formatMoney(deal.totalCents, parseCurrency(deal.currency)) },
        },
        href: orderId ? `/orders/${orderId}` : undefined,
        to: "both",
        // un rejeu idempotent renvoie la même réponse sans renotifier
        dedupeKey: `shipdeal:${deal.id}:paid`,
      });
    }

    return NextResponse.json(payload);
  } catch (error) {
    if (isUniqueConflict(error)) {
      return NextResponse.json(
        { error: "Paiement déjà en cours", code: "IDEMPOTENT" },
        { status: 409 },
      );
    }
    if (isInsufficientFunds(error)) {
      await recordFailedShipDealPayment({
        token,
        buyerId: session.user.id,
        reason: "INSUFFICIENT_FUNDS",
      });
      return NextResponse.json(
        {
          error: error.message,
          code: "INSUFFICIENT_FUNDS",
          needed: error.needed,
          balance: error.balance,
        },
        { status: 402 },
      );
    }
    if (isShipDealError(error)) {
      if (error.code !== "ALREADY_PAID" && error.code !== "FORBIDDEN_BUYER") {
        await recordFailedShipDealPayment({
          token,
          buyerId: session.user.id,
          reason: error.code,
        });
      }
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: error.status ?? 400 },
      );
    }
    console.error("[shipdeals] checkout", error);
    await recordFailedShipDealPayment({
      token,
      buyerId: session.user.id,
      reason: error instanceof Error ? error.message : "UNKNOWN",
    });
    return NextResponse.json({ error: "Paiement impossible" }, { status: 500 });
  }
}

export const POST = withWalletPin(["shipdeal.checkout"], handlePOST);
