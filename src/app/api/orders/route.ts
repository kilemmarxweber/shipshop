import { withWalletPin } from "@/lib/security/wallet-pin/guard";
import { refusePendingPasswordChange } from "@/lib/security/money-access";
import { hideBodySaleFees, hideSaleFees } from "@/lib/order-privacy";
import { hideHandoverSecrets } from "@/lib/handover";
import { NextResponse } from "next/server";
import { withSettlements } from "@/lib/seller-fees";
import { z } from "zod";
import {
  buyerNoteSchema,
  cleanBuyerNote,
  OptionInputError,
  optionIdsSchema,
  optionsKeyOf,
} from "@/lib/options/options";
import type { Prisma } from "@/generated/prisma/client";
import { isInsufficientFunds, purchaseProduct } from "@/lib/checkout";
import { announceLivePurchases } from "@/lib/growth/live-purchase";
import { notifyOrderEvent } from "@/lib/messaging/notify";
import { notifyBuyerOrdersPaid, scheduleNotice } from "@/lib/notify/order-notices";
import { reachablePhone } from "@/lib/phone";
import { prisma, withDbRetry } from "@/lib/prisma";
import { enforceApiSecurity } from "@/lib/security";
import { getSession } from "@/lib/session";
import { idempotencyFrom } from "@/lib/payments/ledger";
import {
  beginIdempotentInTx,
  completeIdempotentInTx,
  findIdempotentOp,
  fingerprintPayload,
  isUniqueConflict,
} from "@/lib/payments/idempotent-op";
import { lossViews } from "@/lib/delivery/loss-status";
import { authorizedReturns } from "@/lib/delivery/return-authorization";
import { SHOP_HOURS_SELECT } from "@/lib/shop-hours";
import { assertCanManageShop, shopRolesOf } from "@/lib/shop-access";
import { roleCan } from "@/lib/business/roles";
import { TRANSPORT_MODES } from "@/lib/transport/rules";
import {
  MULTI_SHOP_ORDERS,
  isMultiShop,
  shopOrderCounts,
  shopOrdersScope,
} from "@/lib/shop-orders";
import { refuseWorkAccountPurchase } from "@/lib/work-account";
import { ORDER_LOTS } from "@/lib/lots/lots.server";

const createSchema = z.object({
  productId: z.string().min(1),
  fulfillmentType: z.enum(["DELIVERY", "PICKUP"]),
  deliveryCityId: z.string().max(80).optional().nullable(),
  deliveryCity: z.string().max(80).optional().nullable(),
  deliveryAddress: z.string().max(400).optional().nullable(),
  deliveryCommune: z.string().max(120).optional().nullable(),
  deliveryQuartier: z.string().max(120).optional().nullable(),
  deliveryAvenue: z.string().max(120).optional().nullable(),
  deliveryParcelle: z.string().max(40).optional().nullable(),
  deliveryLat: z.number().optional().nullable(),
  deliveryLng: z.number().optional().nullable(),
  contactPhone: z.string().min(10).max(24),
  optionColor: z.string().max(40).optional().nullable(),
  optionSize: z.string().max(20).optional().nullable(),
  /** Options choisies (accompagnements, suppléments) : prix relus sur le serveur. */
  optionIds: optionIdsSchema.optional().nullable(),
  buyerNote: buyerNoteSchema,
  attributedCreatorId: z.string().min(1).optional().nullable(),
  /** Boutique dans une autre ville : moyen de transport choisi. */
  transportMode: z.enum(TRANSPORT_MODES).optional().nullable(),
  idempotencyKey: z.string().min(8).max(128).optional(),
});

const ACTIVE = [
  "PAID",
  "ASSIGNED",
  "FULFILLING",
  "OUT_FOR_DELIVERY",
  "READY_FOR_PICKUP",
  "AWAITING_CONFIRM",
  "FAILED",
];
const HISTORY = ["DELIVERED", "PICKED_UP", "CANCELLED", "REFUNDED"];
/** À traiter par la boutique (un échec n'attend plus rien d'elle). */
const OPEN = ACTIVE.filter((status) => status !== "FAILED");

/** Jamais les pièces d'identité, l'adresse ni la position du livreur (voir /tracking). */
const LIST_COURIER = {
  id: true,
  name: true,
  firstName: true,
  phone: true,
} satisfies Prisma.CourierSelect;

/** Commande vue par la boutique : article, livreur, client (sans le code de remise). */
const VENDOR_INCLUDE = {
  product: {
    select: { id: true, title: true, images: true, status: true },
  },
  shop: {
    select: { id: true, name: true, slug: true, ...SHOP_HOURS_SELECT },
  },
  // La boutique vérifie de visu qui se présente (le scan reste seul à libérer le colis).
  courier: {
    select: { ...LIST_COURIER, passportPhotoUrl: true, company: { select: { legalName: true } } },
  },
  pickupReceipt: true,
  handover: {
    select: {
      id: true,
      code: true,
      completedAt: true,
      qrPayload: true,
      shipment: { select: { id: true, status: true } },
    },
  },
  buyer: { select: { id: true, name: true, phone: true, email: true } },
  // Traçabilité : lots (numéro, péremption) des unités vendues.
  lots: ORDER_LOTS,
} satisfies Prisma.OrderInclude;

/**
 * Boutiques dont le compte ne voit pas les montants (équipier sans « sales.read »,
 * ex. gestionnaire des commandes). Propriétaire et équipe Kuetu Shop : aucune.
 */
async function salesHidden(userId: string, orders: { shopId: string }[], isPlatform: boolean) {
  if (isPlatform || !orders.length) return new Set<string>();
  const ids = [...new Set(orders.map((order) => order.shopId))];
  const shops = await withDbRetry(() =>
    prisma.shop.findMany({ where: { id: { in: ids } }, select: { id: true, ownerUserId: true } }),
  );
  const roles = await shopRolesOf(userId, shops);
  return new Set(ids.filter((id) => !roleCan(roles.get(id), "sales.read")));
}

/** Règlement, accord de retour, colis perdu et téléphone joignable ; jamais le code de remise. */
async function vendorView(
  orders: Prisma.OrderGetPayload<{ include: typeof VENDOR_INCLUDE }>[],
  hidden: Set<string> = new Set(),
) {
  const [settled, returnsOk, losses] = await Promise.all([
    withSettlements(orders),
    authorizedReturns(orders),
    lossViews(orders.filter((order) => order.courierPickedUpAt).map((order) => order.id), "SHOP"),
  ]);
  return settled.map((order) => ({
    ...(hidden.has(order.shopId)
      ? hideSaleFees({ ...hideHandoverSecrets(order), settlement: null })
      : hideHandoverSecrets(order)),
    returnAuthorized: returnsOk.has(order.id),
    loss: losses.get(order.id) ?? null,
    buyer: { ...order.buyer, phone: reachablePhone(order.buyer.phone) },
  }));
}

export async function GET(req: Request) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }
  const blocked = await enforceApiSecurity({
    request: req,
    bucket: "orders",
    session,
    failClosed: true,
  });
  if (blocked) return blocked;

  try {
    const { searchParams } = new URL(req.url);
    const period = searchParams.get("period") ?? "all";
    const statusFilter = searchParams.get("status") ?? "all";
    const shopId = searchParams.get("shopId");

    let since: Date | undefined;
    const now = Date.now();
    if (period === "7d") since = new Date(now - 7 * 864e5);
    else if (period === "30d") since = new Date(now - 30 * 864e5);
    else if (period === "90d") since = new Date(now - 90 * 864e5);

    const statusWhere =
      statusFilter === "active"
        ? { status: { in: ACTIVE as never[] } }
        : statusFilter === "history"
          ? { status: { in: HISTORY as never[] } }
          : {};

    // Plusieurs boutiques à la fois (`all` ou liste) : mêmes champs, plus les
    // totaux par boutique pour les blocs de l'app.
    if (shopId && isMultiShop(shopId)) {
      const scope = await shopOrdersScope(session.user.id, shopId);
      if (!scope.ok) {
        return NextResponse.json({ error: scope.error }, { status: scope.status });
      }
      const where = {
        ...scope.where,
        ...(since ? { createdAt: { gte: since } } : {}),
        ...statusWhere,
      };
      const [orders, shopCounts] = await Promise.all([
        withDbRetry(() =>
          prisma.order.findMany({
            where,
            include: VENDOR_INCLUDE,
            orderBy: { createdAt: "desc" },
            take: MULTI_SHOP_ORDERS,
          }),
        ),
        shopOrderCounts(where, OPEN),
      ]);
      const hidden = await salesHidden(session.user.id, orders, scope.isPlatform);
      return NextResponse.json({ orders: await vendorView(orders, hidden), shopCounts });
    }

    // Vendor shop filter
    if (shopId) {
      const shop = await withDbRetry(() =>
        prisma.shop.findUnique({ where: { id: shopId } }),
      );
      if (!shop) {
        return NextResponse.json({ error: "Business introuvable" }, { status: 404 });
      }
      const access = await assertCanManageShop(session.user.id, shop.id, "orders.read");
      if (!access.ok) {
        return NextResponse.json({ error: "Accès refusé" }, { status: 403 });
      }

      const orders = await withDbRetry(() =>
        prisma.order.findMany({
          where: {
            shopId,
            ...(since ? { createdAt: { gte: since } } : {}),
            ...statusWhere,
          },
          include: VENDOR_INCLUDE,
          orderBy: { createdAt: "desc" },
          take: 80,
        }),
      );
      // Sans « sales.read » (gestionnaire des commandes) : ni commission ni montant net.
      const hidden = roleCan(access.role, "sales.read") ? new Set<string>() : new Set([shop.id]);
      return NextResponse.json({ orders: await vendorView(orders, hidden) });
    }

    const orders = await withDbRetry(() =>
      prisma.order.findMany({
        where: {
          buyerId: session.user.id,
          ...(since ? { createdAt: { gte: since } } : {}),
          ...statusWhere,
        },
        include: {
          product: {
            select: { id: true, title: true, images: true, status: true },
          },
          shop: {
            select: { id: true, name: true, slug: true, ...SHOP_HOURS_SELECT },
          },
          courier: { select: LIST_COURIER },
          pickupReceipt: true,
          handover: {
            select: {
              id: true,
              code: true,
              completedAt: true,
              qrPayload: true,
              shipment: { select: { id: true, status: true } },
            },
          },
          lots: ORDER_LOTS,
        },
        orderBy: { createdAt: "desc" },
        take: 80,
      }),
    );

    return NextResponse.json({ orders: orders.map((order) => hideSaleFees(order)) });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Erreur commandes";
    console.error("[api/orders GET]", message);
    return NextResponse.json({ error: message, orders: [] }, { status: 500 });
  }
}

async function handlePOST(req: Request) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }
  const pending = await refusePendingPasswordChange(session.user.id);
  if (pending) return pending;
  const refused = await refuseWorkAccountPurchase(session.user.id);
  if (refused) return refused;

  let key = "";
  try {
    const body = createSchema.parse(await req.json());
    key = idempotencyFrom(req, body.idempotencyKey);
    const requestHash = fingerprintPayload({
      productId: body.productId,
      fulfillmentType: body.fulfillmentType,
      // Absent des anciennes apps : leur empreinte reste la même.
      ...(body.deliveryCityId ? { deliveryCityId: body.deliveryCityId } : {}),
      deliveryCity: body.deliveryCity,
      deliveryAddress: body.deliveryAddress,
      deliveryCommune: body.deliveryCommune,
      deliveryQuartier: body.deliveryQuartier,
      deliveryAvenue: body.deliveryAvenue,
      deliveryParcelle: body.deliveryParcelle,
      deliveryLat: body.deliveryLat,
      deliveryLng: body.deliveryLng,
      contactPhone: body.contactPhone,
      optionColor: body.optionColor,
      optionSize: body.optionSize,
      // Absents des anciennes apps : leur empreinte reste la même.
      ...(body.optionIds?.length ? { optionIds: optionsKeyOf(body.optionIds) } : {}),
      ...(cleanBuyerNote(body.buyerNote) ? { buyerNote: cleanBuyerNote(body.buyerNote) } : {}),
      attributedCreatorId: body.attributedCreatorId,
      ...(body.transportMode ? { transportMode: body.transportMode } : {}),
    });

    const prior = await findIdempotentOp({
      userId: session.user.id,
      scope: "ORDER",
      key,
    });
    if (prior?.status === "COMPLETED" && prior.response) {
      return NextResponse.json(hideBodySaleFees(prior.response), {
        status: prior.httpStatus || 201,
        headers: { "x-idempotent-replay": "1" },
      });
    }

    const result = await withDbRetry(() =>
      prisma.$transaction(async (tx) => {
        const began = await beginIdempotentInTx(tx, {
          userId: session.user.id,
          scope: "ORDER",
          key,
          requestHash,
        });
        if (began.replayed) return began.replay.response;
        const purchased = await purchaseProduct(
          tx,
          session.user.id,
          body.productId,
          {
            fulfillmentType: body.fulfillmentType,
            deliveryCityId: body.deliveryCityId,
            deliveryCity: body.deliveryCity,
            deliveryAddress: body.deliveryAddress,
            deliveryCommune: body.deliveryCommune,
            deliveryQuartier: body.deliveryQuartier,
            deliveryAvenue: body.deliveryAvenue,
            deliveryParcelle: body.deliveryParcelle,
            deliveryLat: body.deliveryLat,
            deliveryLng: body.deliveryLng,
            contactPhone: body.contactPhone,
            optionColor: body.optionColor,
            optionSize: body.optionSize,
            optionIds: body.optionIds,
            buyerNote: body.buyerNote,
            transportMode: body.transportMode,
          },
          { attributedCreatorId: body.attributedCreatorId },
        );
        const payload = { ...purchased, replayed: false };
        await completeIdempotentInTx(tx, {
          userId: session.user.id,
          scope: "ORDER",
          key,
          httpStatus: 201,
          response: payload,
        });
        return payload;
      }),
    );

    const order =
      result &&
      typeof result === "object" &&
      "order" in result
        ? (
            result as {
              order?: {
                id: string;
                fulfillmentType: string;
                courierId?: string | null;
              };
            }
          ).order
        : undefined;
    if (order) {
      // Achat direct pendant le live de la boutique : annoncé à tout le live.
      void announceLivePurchases(session.user.id, [order.id]);
      scheduleNotice("order paid", () => notifyBuyerOrdersPaid([order.id]));
      void import("@/lib/delivery/service")
        .then(({ notifyShopNewOrder }) => notifyShopNewOrder(order.id))
        .catch(console.error);
      const eventKey =
        order.fulfillmentType === "PICKUP"
          ? "PICKUP_READY"
          : order.courierId
            ? "COURIER_ASSIGNED"
            : null;
      if (eventKey)
        void notifyOrderEvent(order.id, eventKey).catch(console.error);
    }

    return NextResponse.json(hideBodySaleFees(result), { status: 201 });
  } catch (error) {
    if (isUniqueConflict(error) && key) {
      const row = await findIdempotentOp({
        userId: session.user.id,
        scope: "ORDER",
        key,
      });
      if (row?.status === "COMPLETED" && row.response) {
        return NextResponse.json(hideBodySaleFees(row.response), {
          status: row.httpStatus || 201,
        });
      }
    }
    if (isInsufficientFunds(error)) {
      return NextResponse.json(
        {
          error: "Solde insuffisant — rechargez votre portefeuille",
          code: "INSUFFICIENT_FUNDS",
          needed: error.needed ?? 0,
          balance: error.balance ?? 0,
        },
        { status: 402 },
      );
    }
    if (error instanceof OptionInputError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    }
    const message =
      error instanceof Error ? error.message : "Erreur commande";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}

export const POST = withWalletPin(["orders.create"], handlePOST);
