import { NextResponse } from "next/server";
import { z } from "zod";
import {
  HANDOVER_CLOSED_STATUSES,
  parseHandoverQrPayload,
} from "@/lib/handover";
import {
  notifyBuyerConfirmInApp,
  notifyOrderEvent,
} from "@/lib/messaging/notify";
import { prisma, withDbRetry } from "@/lib/prisma";
import { getSession } from "@/lib/session";
import { recordCourierStep } from "@/lib/shipments/courier-step";
import { lockShipment } from "@/lib/shipments/money";
import { SHIPMENT_ORDER_ERROR } from "@/lib/shipments/plan";
import { canStaffShop } from "@/lib/shop-access";
import { maybeCompleteShopHandover } from "@/lib/shop-handover";

const schema = z.object({
  orderId: z.string().optional(),
  code: z.string().optional(),
  qrPayload: z.string().optional(),
  note: z.string().max(300).optional(),
});

async function assertCanScanHandover(
  userId: string,
  shopId: string,
  courierUserId?: string | null,
) {
  if (courierUserId && courierUserId === userId) return true;
  return canStaffShop(userId, shopId);
}

function isClosed(status: string) {
  return (HANDOVER_CLOSED_STATUSES as readonly string[]).includes(status);
}

type PendingOrder = {
  id: string;
  status: string;
  product: { title: string; images: string[] };
  pickupReceipt: { scannedAt: Date | null; redeemedAt: Date | null } | null;
};

function pendingItems(orders: PendingOrder[]) {
  return orders.filter(
    (o) =>
      !isClosed(o.status) &&
      !o.pickupReceipt?.redeemedAt &&
      !o.pickupReceipt?.scannedAt,
  );
}

async function scanOrder(input: {
  orderId: string;
  userId: string;
  note?: string;
  fromQr: boolean;
}) {
  const order = await withDbRetry(() =>
    prisma.order.findUnique({
      where: { id: input.orderId },
      include: {
        pickupReceipt: true,
        product: { select: { title: true, images: true } },
        shop: { select: { id: true, name: true } },
        buyer: { select: { id: true, name: true } },
        courier: { select: { userId: true } },
        handover: { include: { shipment: { select: { id: true, status: true } } } },
      },
    }),
  );
  if (!order || !order.pickupReceipt) {
    return NextResponse.json(
      { error: "Commande ou reçu introuvable" },
      { status: 404 },
    );
  }

  const canScan = await assertCanScanHandover(
    input.userId,
    order.shopId,
    order.courier?.userId,
  );
  if (!canScan) {
    return NextResponse.json(
      { error: "Seul le vendeur ou le livreur assigné peut scanner la remise" },
      { status: 403 },
    );
  }
  // Colis venu d'une autre ville : seul le livreur choisi par le partenaire scanne.
  const shipment = order.handover?.shipment ?? null;
  const byCourier = order.courier?.userId === input.userId;
  if (shipment && !(byCourier && shipment.status === "DELIVERING")) {
    return NextResponse.json({ error: SHIPMENT_ORDER_ERROR }, { status: 409 });
  }

  if (order.pickupReceipt.redeemedAt) {
    return NextResponse.json(
      { error: "Livraison déjà confirmée par le client", alreadyRedeemed: true },
      { status: 409 },
    );
  }

  if (isClosed(order.status)) {
    return NextResponse.json(
      { error: `Commande déjà clôturée (${order.status})` },
      { status: 400 },
    );
  }

  if (order.pickupReceipt.scannedAt || order.status === "AWAITING_CONFIRM") {
    return NextResponse.json({
      status: "AWAITING_CONFIRM",
      order,
      message:
        "Article déjà scanné — en attente de confirmation du client dans Chip Shop",
    });
  }

  const updated = await withDbRetry(() =>
    prisma.$transaction(async (tx) => {
      if (shipment) {
        await lockShipment(tx, shipment.id);
        const now = await tx.shipment.findUniqueOrThrow({ where: { id: shipment.id }, select: { status: true } });
        if (now.status !== "DELIVERING") throw new Error(SHIPMENT_ORDER_ERROR);
      }
      await tx.pickupReceipt.update({
        where: { id: order.pickupReceipt!.id },
        data: { scannedAt: new Date() },
      });

      const next = await tx.order.update({
        where: { id: order.id },
        data: { status: "AWAITING_CONFIRM" },
        include: {
          pickupReceipt: true,
          product: { select: { title: true, images: true } },
          shop: { select: { id: true, name: true } },
          buyer: { select: { id: true, name: true } },
          handover: true,
        },
      });

      await tx.deliveryEvent.create({
        data: {
          orderId: order.id,
          status: "AWAITING_CONFIRM",
          note:
            input.note ??
            (input.fromQr
              ? "QR article — remis, en attente confirmation client"
              : "Code saisi — en attente confirmation client"),
          actorUserId: input.userId,
        },
      });

      await maybeCompleteShopHandover(tx, order.handoverId);
      if (shipment) {
        await recordCourierStep(tx, { shipmentId: shipment.id, action: "scan", actorUserId: input.userId });
      }

      return next;
    }),
  );

  void Promise.allSettled([
    notifyOrderEvent(order.id, "HANDOVER_SCANNED"),
    notifyBuyerConfirmInApp(order.id),
  ]);

  const siblings = order.handoverId
    ? await withDbRetry(() =>
        prisma.order.findMany({
          where: { handoverId: order.handoverId },
          include: {
            product: { select: { title: true, images: true } },
            pickupReceipt: true,
          },
        }),
      )
    : [updated];

  const remaining = siblings.filter(
    (o) =>
      !isClosed(o.status) &&
      !o.pickupReceipt?.redeemedAt &&
      !o.pickupReceipt?.scannedAt,
  ).length;

  return NextResponse.json({
    order: updated,
    status: "AWAITING_CONFIRM",
    remaining,
    handoverCompleted: remaining === 0,
    message:
      remaining > 0
        ? `« ${updated.product.title} » remis. Le client confirme pour payer ce produit. ${remaining} autre(s) article(s) de cette boutique ont encore leur QR.`
        : `« ${updated.product.title} » remis — QR de cette boutique terminé. Le client confirme pour payer ce produit uniquement.`,
  });
}

/**
 * Étape 1 — le vendeur / livreur scanne le QR de l’article (ou le QR boutique).
 * Cet article est déduit et payé à la confirmation client. Les autres boutiques
 * et les autres articles gardent leur propre QR.
 */
export async function POST(req: Request) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }

  try {
    const body = schema.parse(await req.json());
    let orderId = body.orderId;
    let code = body.code?.trim().toUpperCase();
    let handoverId: string | undefined;
    const parsed = body.qrPayload
      ? parseHandoverQrPayload(body.qrPayload)
      : null;

    if (parsed) {
      code = parsed.c;
      if (parsed.v === 2) handoverId = parsed.g;
      else orderId = parsed.o;
    }

    if (handoverId && code) {
      const handover = await withDbRetry(() =>
        prisma.shopHandover.findUnique({
          where: { id: handoverId },
          include: {
            shop: { select: { id: true, name: true } },
            orders: {
              include: {
                product: { select: { title: true, images: true } },
                pickupReceipt: true,
              },
            },
          },
        }),
      );
      if (!handover || handover.code.toUpperCase() !== code) {
        return NextResponse.json(
          { error: "QR boutique invalide" },
          { status: 400 },
        );
      }
      if (parsed && parsed.s !== handover.shopId) {
        return NextResponse.json(
          { error: "QR d’une autre boutique" },
          { status: 403 },
        );
      }
      const isVendor = await canStaffShop(session.user.id, handover.shopId);
      // Livreur affecté (livraison locale, ou partenaire d'une autre ville) :
      // il ne remet que ses propres articles de ce QR.
      const carried = isVendor
        ? null
        : await withDbRetry(() =>
            prisma.order.findMany({
              where: { handoverId: handover.id, courier: { userId: session.user.id } },
              select: { id: true },
            }),
          );
      if (carried && carried.length === 0) {
        return NextResponse.json(
          { error: "Seul le vendeur de cette boutique peut valider ce QR" },
          { status: 403 },
        );
      }
      if (handover.completedAt) {
        return NextResponse.json({
          handoverCompleted: true,
          message: "QR boutique déjà terminé — tous les articles sont remis ou annulés",
        });
      }

      const pending = pendingItems(handover.orders).filter(
        (o) => !carried || carried.some((c) => c.id === o.id),
      );
      if (pending.length === 0) {
        return NextResponse.json({
          handoverCompleted: true,
          message: "Plus d’article à remettre pour ce QR",
        });
      }

      const chosen =
        orderId && pending.some((o) => o.id === orderId)
          ? orderId
          : pending.length === 1
            ? pending[0].id
            : null;

      if (!chosen) {
        return NextResponse.json({
          needsItem: true,
          handoverId: handover.id,
          shopName: handover.shop.name,
          items: pending.map((o) => ({
            id: o.id,
            title: o.product.title,
            images: o.product.images,
          })),
          message: "Choisis l’article que tu remets maintenant",
        });
      }

      return scanOrder({
        orderId: chosen,
        userId: session.user.id,
        note: body.note,
        fromQr: Boolean(body.qrPayload),
      });
    }

    if (!orderId && code) {
      const byShopCode = await withDbRetry(() =>
        prisma.shopHandover.findUnique({
          where: { code },
          include: {
            shop: { select: { id: true, name: true } },
            orders: {
              include: {
                product: { select: { title: true, images: true } },
                pickupReceipt: true,
              },
            },
          },
        }),
      );
      if (byShopCode) {
        const isVendor = await canStaffShop(
          session.user.id,
          byShopCode.shopId,
        );
        if (!isVendor) {
          return NextResponse.json(
            { error: "Seul le vendeur de cette boutique peut valider ce QR" },
            { status: 403 },
          );
        }
        const pending = pendingItems(byShopCode.orders);
        if (pending.length === 0) {
          return NextResponse.json({
            handoverCompleted: true,
            message: "QR boutique déjà terminé",
          });
        }
        if (pending.length > 1) {
          return NextResponse.json({
            needsItem: true,
            handoverId: byShopCode.id,
            shopName: byShopCode.shop.name,
            items: pending.map((o) => ({
              id: o.id,
              title: o.product.title,
              images: o.product.images,
            })),
            message: "Choisis l’article que tu remets maintenant",
          });
        }
        return scanOrder({
          orderId: pending[0].id,
          userId: session.user.id,
          note: body.note,
          fromQr: false,
        });
      }
    }

    if (!orderId || !code) {
      return NextResponse.json(
        { error: "orderId + code, ou qrPayload requis" },
        { status: 400 },
      );
    }

    const order = await withDbRetry(() =>
      prisma.order.findUnique({
        where: { id: orderId },
        include: { pickupReceipt: true, handover: true },
      }),
    );
    if (!order?.pickupReceipt) {
      return NextResponse.json(
        { error: "Commande ou reçu introuvable" },
        { status: 404 },
      );
    }
    const expected = (
      order.handover?.code ?? order.pickupReceipt.code
    ).toUpperCase();
    const itemCode = order.pickupReceipt.code.toUpperCase();
    if (code !== expected && code !== itemCode) {
      return NextResponse.json({ error: "Code QR / reçu invalide" }, { status: 400 });
    }

    return scanOrder({
      orderId,
      userId: session.user.id,
      note: body.note,
      fromQr: Boolean(body.qrPayload),
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Validation impossible";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
