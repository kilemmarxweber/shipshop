import { hideSaleFees } from "@/lib/order-privacy";
import { NextResponse } from "next/server";
import { z } from "zod";
import {
  HANDOVER_CLOSED_STATUSES,
  hideHandoverSecrets,
  parseHandoverQrPayload,
} from "@/lib/handover";
import { cartCode, cartOfOrder, cartOrderIds } from "@/lib/cart-handover";
import { takeDistributedRateLimit } from "@/lib/security/rate-limit";
import {
  notifyBuyerConfirmInApp,
  notifyOrderEvent,
} from "@/lib/messaging/notify";
import { prisma, withDbRetry } from "@/lib/prisma";
import { getSession } from "@/lib/session";
import { recordCourierStep } from "@/lib/shipments/courier-step";
import { lockShipment } from "@/lib/shipments/money";
import { CANCEL_ACCEPTED_MESSAGE, cancelAccepted } from "@/lib/cancel-request/guard";
import { SHIPMENT_ORDER_ERROR } from "@/lib/shipments/plan";
import { canStaffShop } from "@/lib/shop-access";
import { maybeCompleteShopHandover } from "@/lib/shop-handover";

/** Le mot « clôturée » est lu par les applications déjà installées. */
const CLOSED_WORD: Record<string, string> = {
  DELIVERED: "livrée",
  PICKED_UP: "retirée",
  CANCELLED: "annulée",
  REFUNDED: "remboursée",
};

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
  return canStaffShop(userId, shopId, "orders.manage");
}

const WRONG_PARCEL =
  "Ce code appartient à un autre colis : vérifiez le nom et l'article avant de remettre";

/** « cs-ab12cd-9f3e », « AB12CD9F3E » → formes exactes enregistrées. */
function codeForms(typed: string) {
  const body = typed.replace(/[^A-Z0-9]/g, "").replace(/^CS/, "");
  if (body.length === 6) return `CS-${body}`;
  if (body.length === 10) return `CS-${body.slice(0, 6)}-${body.slice(6)}`;
  return typed;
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

function pendingItems<T extends PendingOrder>(orders: T[]) {
  return orders.filter(
    (o) =>
      !isClosed(o.status) &&
      !o.pickupReceipt?.redeemedAt &&
      !o.pickupReceipt?.scannedAt,
  );
}

/**
 * QR du panier : seuls les articles que CE compte peut remettre (sa boutique,
 * ou les courses dont il est le livreur). Les autres boutiques ne sont ni
 * montrées ni touchées.
 */
async function scanCart(input: {
  checkoutId: string;
  code: string;
  orderId?: string;
  userId: string;
  note?: string;
}) {
  if (input.code !== cartCode(input.checkoutId)) {
    return NextResponse.json({ error: "QR panier invalide" }, { status: 400 });
  }
  const ids = await cartOrderIds(input.checkoutId);
  const orders = await withDbRetry(() =>
    prisma.order.findMany({
      where: { id: { in: ids } },
      include: {
        product: { select: { title: true, images: true } },
        shop: { select: { id: true, name: true } },
        pickupReceipt: true,
        courier: { select: { userId: true } },
        handover: { select: { shipment: { select: { id: true } } } },
      },
      orderBy: { createdAt: "asc" },
    }),
  );
  const staffed = new Set<string>();
  for (const shopId of new Set(orders.map((o) => o.shopId))) {
    if (await canStaffShop(input.userId, shopId, "orders.manage")) staffed.add(shopId);
  }
  const mine = orders.filter((o) =>
    // Entre villes, seul le livreur du partenaire remet : pas la boutique.
    o.courier?.userId === input.userId ? true : staffed.has(o.shopId) && !o.handover?.shipment,
  );
  if (mine.length === 0) {
    return NextResponse.json(
      { error: "Aucun article de ce panier n'est à remettre par votre boutique" },
      { status: 403 },
    );
  }
  const pending = pendingItems(mine);
  if (input.orderId && !pending.some((o) => o.id === input.orderId)) {
    return NextResponse.json({ error: WRONG_PARCEL }, { status: 422 });
  }
  if (pending.length === 0) {
    return NextResponse.json({
      handoverCompleted: true,
      message: "Vos articles de ce panier sont déjà remis ou annulés",
    });
  }
  const chosen = input.orderId ?? (pending.length === 1 ? pending[0].id : null);
  if (!chosen) {
    const shops = new Set(pending.map((o) => o.shop.name));
    return NextResponse.json({
      needsItem: true,
      shopName: shops.size === 1 ? pending[0].shop.name : null,
      items: pending.map((o) => ({ id: o.id, title: o.product.title, images: o.product.images })),
      message: "Choisis l’article que tu remets maintenant",
    });
  }
  return scanOrder({ orderId: chosen, userId: input.userId, note: input.note, fromQr: true });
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
        handover: { include: { shipment: { select: { id: true, leadId: true, status: true } } } },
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

  // Livraison : le livreur ne remet que ce qu'il a retiré (étiquette scannée),
  // et la boutique ne valide pas un colis qui est entre ses mains.
  if (order.fulfillmentType === "DELIVERY" && order.courier?.userId) {
    if (byCourier && !order.courierPickedUpAt) {
      return NextResponse.json(
        {
          error: "Scannez d'abord l'étiquette du colis à la boutique",
          code: "PARCEL_SCAN_REQUIRED",
        },
        { status: 422 },
      );
    }
    if (!byCourier && order.courierPickedUpAt) {
      return NextResponse.json(
        { error: "Ce colis est chez le livreur : lui seul valide la remise" },
        { status: 422 },
      );
    }
  }

  if (order.pickupReceipt.redeemedAt) {
    return NextResponse.json(
      { error: "Livraison déjà confirmée par le client", alreadyRedeemed: true },
      { status: 409 },
    );
  }

  if (await cancelAccepted(prisma, order.id)) {
    return NextResponse.json({ error: CANCEL_ACCEPTED_MESSAGE }, { status: 409 });
  }

  if (isClosed(order.status)) {
    return NextResponse.json(
      { error: `Commande déjà clôturée (${CLOSED_WORD[order.status] ?? "terminée"})` },
      { status: 400 },
    );
  }

  // Le livreur scanne aussi : seule la boutique reçoit la part Kwetu Shop.
  const isSeller =
    order.buyer.id !== input.userId && (await canStaffShop(input.userId, order.shopId, "sales.read"));
  const forScanner = <T extends object>(row: T) => (isSeller ? row : hideSaleFees(row));

  if (order.pickupReceipt.scannedAt || order.status === "AWAITING_CONFIRM") {
    return NextResponse.json({
      status: "AWAITING_CONFIRM",
      order: forScanner(hideHandoverSecrets(order)),
      message:
        "Article déjà scanné — en attente de confirmation du client dans Kwetu Shop",
    });
  }

  const updated = await withDbRetry(() =>
    prisma.$transaction(async (tx) => {
      if (shipment) {
        await lockShipment(tx, shipment.leadId ?? shipment.id);
        const now = await tx.shipment.findUniqueOrThrow({ where: { id: shipment.id }, select: { status: true } });
        if (now.status !== "DELIVERING") throw new Error(SHIPMENT_ORDER_ERROR);
      }
      // Verrou sur la commande (comme l'annulation) : jamais de remise sur une
      // commande annulée entre-temps, ni deux scans du même article.
      const open = await tx.order.updateMany({
        where: {
          id: order.id,
          status: { notIn: [...HANDOVER_CLOSED_STATUSES, "AWAITING_CONFIRM"] },
        },
        data: { updatedAt: new Date() },
      });
      // Acceptée à l'instant : la commande est verrouillée, la réponse est sûre.
      if (await cancelAccepted(tx, order.id)) throw new Error(CANCEL_ACCEPTED_MESSAGE);
      const claimed = open.count
        ? await tx.pickupReceipt.updateMany({
            where: { id: order.pickupReceipt!.id, scannedAt: null, redeemedAt: null },
            data: { scannedAt: new Date() },
          })
        : { count: 0 };
      if (claimed.count !== 1) {
        throw new Error("La commande vient de changer : actualisez avant de remettre");
      }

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
        await recordCourierStep(tx, {
          shipmentId: shipment.leadId ?? shipment.id,
          action: "scan",
          actorUserId: input.userId,
        });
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
    order: forScanner(hideHandoverSecrets(updated)),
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

  // Freine la recherche de codes au hasard.
  const limited = await takeDistributedRateLimit(
    `handover:${session.user.id}`,
    60,
    10 * 60 * 1000,
  );
  if (!limited.allowed) {
    return NextResponse.json(
      { error: "Trop d’essais, réessayez dans quelques minutes" },
      { status: 429, headers: { "Retry-After": String(limited.retryAfterSec) } },
    );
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
      if (parsed.v === 3) {
        return scanCart({
          checkoutId: parsed.k!,
          code: parsed.c,
          orderId,
          userId: session.user.id,
          note: body.note,
        });
      }
      if (parsed.v === 2) handoverId = parsed.g;
      else {
        // L'écran annonce une commande, le QR en désigne une autre.
        if (orderId && orderId !== parsed.o) {
          return NextResponse.json({ error: WRONG_PARCEL }, { status: 422 });
        }
        orderId = parsed.o;
      }
    } else if (code) {
      code = codeForms(code);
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
      const isVendor = await canStaffShop(session.user.id, handover.shopId, "orders.manage");
      // Livreur affecté (livraison locale, ou partenaire d'une autre ville) :
      // il ne remet que ses propres articles de ce QR.
      const carried = isVendor
        ? null
        : await withDbRetry(() =>
            prisma.order.findMany({
              where: {
                courier: { userId: session.user.id },
                // Envoi groupé : le même livreur porte aussi les colis rattachés.
                handover: { OR: [{ id: handover.id }, { shipment: { lead: { handoverId: handover.id } } }] },
              },
              include: { product: { select: { title: true, images: true } }, pickupReceipt: true },
            }),
          );
      if (carried && carried.length === 0) {
        return NextResponse.json(
          { error: "Seul le vendeur de cette boutique peut valider ce QR" },
          { status: 403 },
        );
      }
      const pending = pendingItems(carried ?? handover.orders);
      if (handover.completedAt && pending.length === 0) {
        return NextResponse.json({
          handoverCompleted: true,
          message: "QR boutique déjà terminé — tous les articles sont remis ou annulés",
        });
      }
      if (pending.length === 0) {
        return NextResponse.json({
          handoverCompleted: true,
          message: "Plus d’article à remettre pour ce QR",
        });
      }

      if (orderId && !pending.some((o) => o.id === orderId)) {
        return NextResponse.json({ error: WRONG_PARCEL }, { status: 422 });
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
          "orders.manage",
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

    // Code d'article saisi seul (la boutique ne le connaît pas d'avance).
    if (!orderId && code) {
      const receipt = await withDbRetry(() =>
        prisma.pickupReceipt.findUnique({ where: { code }, select: { orderId: true } }),
      );
      orderId = receipt?.orderId;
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
    // QR panier : article choisi après le scan.
    const checkoutId = code.startsWith("CT-") ? await cartOfOrder(order.id, order.buyerId) : null;
    const fromCart = checkoutId != null && code === cartCode(checkoutId);
    if (code !== expected && code !== itemCode && !fromCart) {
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
