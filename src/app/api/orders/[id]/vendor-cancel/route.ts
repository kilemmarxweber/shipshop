import { withWalletPin } from "@/lib/security/wallet-pin/guard";
import { refusePendingPasswordChange } from "@/lib/security/money-access";
import { NextResponse } from "next/server";
import { z } from "zod";
import { cancelOrderByVendor } from "@/lib/checkout";
import type { CancelReasonCode } from "@/lib/order-cancel";
import { notifyOrderCancelled, scheduleNotice } from "@/lib/notify/order-notices";
import { canStaffShop } from "@/lib/shop-access";
import { prisma, withDbRetry } from "@/lib/prisma";
import { getSession } from "@/lib/session";

const schema = z.object({
  reason: z.enum([
    "OUT_OF_STOCK",
    "DEFECTIVE",
    "DAMAGED",
    "UNAVAILABLE",
    "LOGISTICS",
    "OTHER",
  ]),
  note: z.string().max(500).optional(),
});

/**
 * Annulation vendeur : rembourse le client + message d'excuse avec motif.
 * Interdit si déjà livré / remis (QR).
 */
async function handlePOST(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }
  const pending = await refusePendingPasswordChange(session.user.id);
  if (pending) return pending;

  try {
    const { id } = await params;
    const body = schema.parse(await req.json());

    // Toutes les boutiques de l'app partagent l'organisation système, dont
    // chaque compte est membre : seul le droit sur la boutique compte.
    const target = await withDbRetry(() =>
      prisma.order.findUnique({ where: { id }, select: { shopId: true } }),
    );
    if (!target) {
      return NextResponse.json({ error: "Commande introuvable" }, { status: 404 });
    }
    if (!(await canStaffShop(session.user.id, target.shopId, "orders.cancel"))) {
      return NextResponse.json({ error: "Accès refusé" }, { status: 403 });
    }

    const result = await withDbRetry(() =>
      prisma.$transaction((tx) =>
        cancelOrderByVendor(
          tx,
          session.user.id,
          id,
          body.reason as CancelReasonCode,
          body.note,
        ),
      ),
    );

    scheduleNotice("order cancelled", () =>
      notifyOrderCancelled(id, { by: "seller", reason: body.reason }),
    );

    return NextResponse.json({
      order: result.order,
      balanceCents: result.balanceCents,
      conversationId: result.conversationId,
      reason: result.reason,
      reasonLabel: result.reasonLabel,
      message: "Commande annulée — client remboursé et notifié",
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Annulation impossible";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}

export const POST = withWalletPin(["order.vendor-cancel"], handlePOST);
