import type {
    Prisma,
    ShipDeal,
    ShipDealActor,
    ShipDealEventType,
    ShipDealStatus,
} from "@/generated/prisma/client";
import { createAppNotice, type NoticeText } from "@/lib/app-notice";
import { purchaseProduct } from "@/lib/checkout";
import { formatMoney, parseCurrency } from "@/lib/money";
import { createShopHandover } from "@/lib/shop-handover";
import { prisma, withDbRetry } from "@/lib/prisma";
import { formatEta, type PreorderNotice } from "@/lib/shipdeal-preorder/notify";
import {
  loadPreorderAccess,
  PREORDER_BLOCK_MESSAGE,
} from "@/lib/shipdeal-preorder/flags";
import { assertNoRefundDue } from "@/lib/shipdeal-preorder/refund-due";
import { payPreorder, validateVariant } from "@/lib/shipdeal-preorder/service";
import { variantKey } from "@/lib/shipdeal-preorder/variant";
import { closedShopMessage, isShopOpen, SHOP_CLOSED_CODE, SHOP_NOT_SELLING_MESSAGE, TYPE_ACTIVE } from "@/lib/shop-open";
import { variantUnitPrice } from "@/lib/variants/variants";
import { randomBytes } from "node:crypto";

type Tx = Prisma.TransactionClient;

export const SHIPDEAL_MESSAGE_KIND = "SHIPDEAL";

export const SHIPDEAL_STATUSES: ShipDealStatus[] = [
  "DRAFT",
  "PENDING",
  "COUNTERED",
  "ACCEPTED",
  "REJECTED",
  "EXPIRED",
  "PAID",
  "CANCELLED",
];

export function isShipDealStatus(value: unknown): value is ShipDealStatus {
  return (
    typeof value === "string" &&
    (SHIPDEAL_STATUSES as string[]).includes(value)
  );
}

const OPEN_STATUSES: ShipDealStatus[] = [
  "DRAFT",
  "PENDING",
  "COUNTERED",
  "ACCEPTED",
];

const PAYABLE_STATUSES: ShipDealStatus[] = ["PENDING", "ACCEPTED"];

export type ShipDealError = Error & { code: string; status?: number };

export function shipDealError(
  message: string,
  code: string,
  status = 400,
): ShipDealError {
  const err = new Error(message) as ShipDealError;
  err.code = code;
  err.status = status;
  return err;
}

export function isShipDealError(error: unknown): error is ShipDealError {
  return (
    error instanceof Error && typeof (error as ShipDealError).code === "string"
  );
}

export function generateShipDealToken() {
  return randomBytes(32).toString("base64url");
}

export function appOrigin() {
  return (
    process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, "") ||
    process.env.BETTER_AUTH_URL?.replace(/\/$/, "") ||
    "http://localhost:3000"
  );
}

export function shipDealPaymentUrl(token: string) {
  return `${appOrigin()}/deal/${token}`;
}

export function computeShipDealAmounts(input: {
  publicPriceCents: number;
  negotiatedCents: number;
  quantity: number;
  shippingCents?: number;
}) {
  const publicPriceCents = Math.floor(input.publicPriceCents);
  const negotiatedCents = Math.floor(input.negotiatedCents);
  const quantity = Math.max(1, Math.floor(input.quantity));
  const shippingCents = Math.max(0, Math.floor(input.shippingCents ?? 0));

  if (publicPriceCents <= 0) {
    throw shipDealError("Prix public invalide", "INVALID_PUBLIC_PRICE");
  }
  if (negotiatedCents < 0) {
    throw shipDealError("Prix négocié négatif interdit", "NEGATIVE_PRICE");
  }
  if (negotiatedCents > publicPriceCents) {
    throw shipDealError(
      "Le prix négocié ne peut pas dépasser le prix public",
      "ABOVE_PUBLIC_PRICE",
    );
  }

  const discountCents = (publicPriceCents - negotiatedCents) * quantity;
  const discountPercent =
    publicPriceCents === 0
      ? 0
      : Number(
          (
            ((publicPriceCents - negotiatedCents) / publicPriceCents) *
            100
          ).toFixed(2),
        );
  const productLineCents = negotiatedCents * quantity;
  const totalCents = productLineCents + shippingCents;

  return {
    publicPriceCents,
    negotiatedCents,
    quantity,
    shippingCents,
    discountCents,
    discountPercent,
    productLineCents,
    totalCents,
  };
}

export function isExpired(deal: Pick<ShipDeal, "expiresAt" | "status">) {
  if (deal.status === "EXPIRED") return true;
  if (!deal.expiresAt) return false;
  return deal.expiresAt.getTime() <= Date.now();
}

const TRANSITIONS: Record<ShipDealStatus, ShipDealStatus[]> = {
  DRAFT: ["PENDING", "CANCELLED"],
  PENDING: [
    "COUNTERED",
    "ACCEPTED",
    "REJECTED",
    "EXPIRED",
    "CANCELLED",
    "PAID",
  ],
  COUNTERED: ["PENDING", "ACCEPTED", "REJECTED", "EXPIRED", "CANCELLED"],
  ACCEPTED: ["PAID", "EXPIRED", "CANCELLED"],
  REJECTED: [],
  EXPIRED: [],
  PAID: [],
  CANCELLED: [],
};

export function assertTransition(from: ShipDealStatus, to: ShipDealStatus) {
  if (from === to) return;
  if (!TRANSITIONS[from].includes(to)) {
    throw shipDealError(
      `Transition ${from} → ${to} interdite`,
      "INVALID_STATUS",
      409,
    );
  }
}

export async function recordShipDealEvent(
  tx: Tx,
  input: {
    shipDealId: string;
    type: ShipDealEventType;
    actorUserId?: string | null;
    meta?: Prisma.InputJsonValue;
  },
) {
  return tx.shipDealEvent.create({
    data: {
      shipDealId: input.shipDealId,
      type: input.type,
      actorUserId: input.actorUserId ?? null,
      meta: input.meta ?? {},
    },
  });
}

export async function markExpiredIfNeeded(tx: Tx, deal: ShipDeal) {
  if (
    deal.status === "EXPIRED" ||
    deal.status === "PAID" ||
    deal.status === "CANCELLED"
  ) {
    return deal;
  }
  if (!isExpired(deal)) return deal;
  assertTransition(deal.status, "EXPIRED");
  const updated = await tx.shipDeal.update({
    where: { id: deal.id },
    data: { status: "EXPIRED" },
  });
  await recordShipDealEvent(tx, {
    shipDealId: deal.id,
    type: "EXPIRED",
    meta: { previous: deal.status },
  });
  return updated;
}

export function dealInclude() {
  return {
    product: {
      select: {
        id: true,
        title: true,
        images: true,
        priceCents: true,
        currency: true,
        quantity: true,
        status: true,
      },
    },
    shop: {
      select: {
        id: true,
        name: true,
        slug: true,
        logoUrl: true,
        ownerUserId: true,
        businessType: { select: { id: true, label: true } },
      },
    },
    buyer: { select: { id: true, name: true, image: true } },
    seller: {
      select: {
        id: true,
        name: true,
        image: true,
        sellerKyc: { select: { status: true } },
      },
    },
    negotiations: { orderBy: { createdAt: "asc" as const } },
    events: { orderBy: { createdAt: "asc" as const }, take: 80 },
    fulfillments: { orderBy: { createdAt: "desc" as const }, take: 5 },
    supply: {
      select: { id: true, status: true, estimatedAt: true, supplierName: true },
    },
  } satisfies Prisma.ShipDealInclude;
}

export type ShipDealWithRelations = Prisma.ShipDealGetPayload<{
  include: ReturnType<typeof dealInclude>;
}>;

export function serializeShipDeal(deal: ShipDealWithRelations) {
  const publicLine = deal.publicPriceCents * deal.quantity;
  return {
    id: deal.id,
    token: deal.token,
    status: deal.status,
    conversationId: deal.conversationId,
    shopId: deal.shopId,
    productId: deal.productId,
    sellerUserId: deal.sellerUserId,
    buyerUserId: deal.buyerUserId,
    publicPriceCents: deal.publicPriceCents,
    negotiatedCents: deal.negotiatedCents,
    quantity: deal.quantity,
    discountCents: deal.discountCents,
    discountPercent: Number(deal.discountPercent),
    shippingCents: deal.shippingCents,
    totalCents: deal.totalCents,
    currency: deal.currency,
    note: deal.note,
    expiresAt: deal.expiresAt?.toISOString() ?? null,
    acceptedAt: deal.acceptedAt?.toISOString() ?? null,
    paidAt: deal.paidAt?.toISOString() ?? null,
    cancelledAt: deal.cancelledAt?.toISOString() ?? null,
    orderId: deal.orderId,
    // ─── ShipDeal 2.0 (précommande) ───
    mode: deal.mode,
    stage: deal.stage,
    stageAt: deal.stageAt?.toISOString() ?? null,
    optionColor: deal.optionColor,
    optionSize: deal.optionSize,
    allocatedQty: deal.allocatedQty,
    estimatedReadyAt: deal.estimatedReadyAt?.toISOString() ?? null,
    delayedAt: deal.delayedAt?.toISOString() ?? null,
    delayReason: deal.delayReason,
    readyAt: deal.readyAt?.toISOString() ?? null,
    completedAt: deal.completedAt?.toISOString() ?? null,
    cancelRequestedAt: deal.cancelRequestedAt?.toISOString() ?? null,
    cancelReason: deal.cancelReason,
    refundedAt: deal.refundedAt?.toISOString() ?? null,
    refundedCents: deal.refundedCents,
    /** Prix déjà versé à la boutique vérifiée pour préparer la commande
     *  (montant net non exposé : la commission reste côté vendeur). */
    sellerAdvanced: Boolean(deal.sellerAdvancedAt && !deal.sellerAdvanceReclaimedAt),
    /** Annulée, remboursement en attente que la boutique rende l'avance */
    refundDueAt: deal.refundDueAt?.toISOString() ?? null,
    refundDueDeadline: deal.refundDueDeadline?.toISOString() ?? null,
    supply: deal.supply
      ? {
          id: deal.supply.id,
          status: deal.supply.status,
          estimatedAt: deal.supply.estimatedAt?.toISOString() ?? null,
          supplierName: deal.supply.supplierName,
        }
      : null,
    fulfillments: deal.fulfillments.map((row) => ({
      id: row.id,
      type: row.type,
      status: row.status,
      deliveryAddress: row.deliveryAddress,
      deliveryCity: row.deliveryCity,
      deliveryCommune: row.deliveryCommune,
      contactPhone: row.contactPhone,
      feeCents: row.feeCents,
      currency: row.currency,
      quotedAt: row.quotedAt?.toISOString() ?? null,
      confirmedAt: row.confirmedAt?.toISOString() ?? null,
      orderId: row.orderId,
      createdAt: row.createdAt.toISOString(),
    })),
    paymentUrl: shipDealPaymentUrl(deal.token),
    createdAt: deal.createdAt.toISOString(),
    updatedAt: deal.updatedAt.toISOString(),
    product: deal.product,
    shop: {
      ...deal.shop,
      verified: deal.seller.sellerKyc?.status === "APPROVED",
    },
    buyer: deal.buyer,
    seller: {
      id: deal.seller.id,
      name: deal.seller.name,
      image: deal.seller.image,
    },
    negotiations: deal.negotiations.map((row) => ({
      id: row.id,
      actorUserId: row.actorUserId,
      actorRole: row.actorRole,
      proposedCents: row.proposedCents,
      quantity: row.quantity,
      note: row.note,
      createdAt: row.createdAt.toISOString(),
    })),
    events: deal.events.map((row) => ({
      id: row.id,
      type: row.type,
      actorUserId: row.actorUserId,
      meta: row.meta,
      createdAt: row.createdAt.toISOString(),
    })),
    display: {
      publicLineCents: publicLine,
      productLineCents: deal.negotiatedCents * deal.quantity,
      exclusiveLabel:
        "Cette offre personnalisée vous est exclusivement réservée.",
    },
  };
}

export async function notifyShipDealParties(input: {
  buyerUserId: string;
  sellerUserId: string;
  /** Clés du dictionnaire `notices` : rendues dans la langue de chacun. */
  text: NoticeText;
  href?: string | null;
  to?: "buyer" | "seller" | "both";
  /** Même événement rejoué (idempotence, double clic) : un seul envoi. */
  dedupeKey?: string;
}) {
  const targets =
    input.to === "buyer"
      ? [input.buyerUserId]
      : input.to === "seller"
        ? [input.sellerUserId]
        : [input.buyerUserId, input.sellerUserId];
  await Promise.all(
    targets.map((userId) =>
      createAppNotice({
        userId,
        text: input.text,
        href: input.href,
        dedupeKey: input.dedupeKey ? `${input.dedupeKey}:${userId}` : undefined,
      }),
    ),
  );
}

export async function assertSellerOfDeal(
  userId: string,
  deal: Pick<ShipDeal, "sellerUserId" | "shopId"> & {
    shop?: { ownerUserId: string | null };
  },
) {
  if (deal.sellerUserId === userId) return;
  if (deal.shop?.ownerUserId && deal.shop.ownerUserId === userId) return;
  throw shipDealError("Accès vendeur refusé", "FORBIDDEN", 403);
}

export async function assertBuyerOfDeal(
  userId: string,
  deal: Pick<ShipDeal, "buyerUserId">,
) {
  if (deal.buyerUserId !== userId) {
    throw shipDealError(
      "Cette offre est réservée à un autre acheteur",
      "FORBIDDEN_BUYER",
      403,
    );
  }
}

export function chatCardBody(deal: {
  publicPriceCents: number;
  negotiatedCents: number;
  discountCents: number;
  discountPercent: unknown;
  quantity: number;
  shippingCents: number;
  totalCents: number;
  currency: string;
  token: string;
  note?: string | null;
  expiresAt?: Date | null;
  mode?: string | null;
  estimatedReadyAt?: Date | null;
  optionColor?: string | null;
  optionSize?: string | null;
}) {
  const currency = parseCurrency(deal.currency);
  const pct = Number(deal.discountPercent);
  const preorder = deal.mode === "PREORDER";
  const lines = [
    preorder ? "ShopDeal privé · Précommande" : "ShopDeal privé",
    `Prix initial : ${formatMoney(deal.publicPriceCents, currency)}`,
    `Réduction : –${formatMoney(deal.discountCents / Math.max(1, deal.quantity), currency)} (${pct} %)`,
    `Prix négocié : ${formatMoney(deal.negotiatedCents, currency)}`,
  ];
  if (deal.quantity > 1) {
    lines.push(`Quantité : ${deal.quantity}`);
  }
  if (deal.shippingCents > 0) {
    lines.push(
      `Livraison : ${formatMoney(deal.shippingCents, currency)}`,
      `Total : ${formatMoney(deal.totalCents, currency)}`,
    );
  }
  const variant = [deal.optionColor, deal.optionSize].filter(Boolean).join(" · ");
  if (variant) lines.push(`Variante : ${variant}`);
  if (preorder) {
    if (deal.estimatedReadyAt) {
      lines.push(`Disponibilité estimée : ${formatEta(deal.estimatedReadyAt)} (estimation)`);
    }
    lines.push(
      "Payez maintenant le produit ; retrait au Business ou livraison (frais à part) quand votre colis sera prêt.",
    );
  }
  if (deal.note?.trim()) lines.push(deal.note.trim());
  lines.push("Offre réservée exclusivement à cet acheteur");
  lines.push(shipDealPaymentUrl(deal.token));
  if (deal.expiresAt) {
    lines.push(`Expire le ${deal.expiresAt.toLocaleString("fr-FR")}`);
  }
  return lines.join("\n");
}

export async function postDealMessage(
  tx: Tx,
  input: {
    conversationId: string;
    senderId: string;
    shipDealId: string;
    body: string;
  },
) {
  const message = await tx.message.create({
    data: {
      conversationId: input.conversationId,
      senderId: input.senderId,
      body: input.body,
      kind: SHIPDEAL_MESSAGE_KIND,
      shipDealId: input.shipDealId,
    },
  });
  await tx.conversation.update({
    where: { id: input.conversationId },
    data: {
      updatedAt: new Date(),
      buyerDeletedAt: null,
      sellerDeletedAt: null,
    },
  });
  return message;
}

export async function createSellerOffer(
  tx: Tx,
  input: {
    conversationId: string;
    sellerUserId: string;
    productId: string;
    negotiatedCents: number;
    quantity?: number;
    shippingCents?: number;
    note?: string | null;
    expiresAt?: Date | null;
    send?: boolean;
    /** PREORDER = achat anticipé (ShipDeal 2.0) ; défaut IN_STOCK */
    mode?: "IN_STOCK" | "PREORDER";
    optionColor?: string | null;
    optionSize?: string | null;
    /** Précommande : date de disponibilité estimée (jamais une garantie) */
    estimatedReadyAt?: Date | null;
  },
) {
  const conversation = await tx.conversation.findUnique({
    where: { id: input.conversationId },
    include: {
      shop: {
        select: {
          id: true,
          ownerUserId: true,
          name: true,
          shipDealPreorderEnabled: true,
          isActive: true,
          suspendedAt: true,
          verification: true,
          businessType: TYPE_ACTIVE,
        },
      },
      product: true,
    },
  });
  if (!conversation) {
    throw shipDealError("Conversation introuvable", "NOT_FOUND", 404);
  }
  if (conversation.shop.ownerUserId !== input.sellerUserId) {
    throw shipDealError(
      "Seul le vendeur peut créer une offre ShopDeal",
      "FORBIDDEN",
      403,
    );
  }
  if (!isShopOpen(conversation.shop)) {
    throw shipDealError(closedShopMessage(conversation.shop), SHOP_CLOSED_CODE, 409);
  }

  const product = await tx.product.findUnique({
    where: { id: input.productId },
  });
  if (!product || product.shopId !== conversation.shopId) {
    throw shipDealError(
      "Produit introuvable dans ce Business",
      "BAD_PRODUCT",
    );
  }
  const preorder = input.mode === "PREORDER";
  const qty = Math.max(1, Math.floor(input.quantity ?? 1));
  if (preorder) {
    // Achat anticipé : pas de stock requis, mais un produit publié.
    // Réservée aux boutiques vérifiées (KYC approuvé) et activées.
    const access = await loadPreorderAccess(tx, conversation.shop);
    if (access.block) {
      throw shipDealError(
        PREORDER_BLOCK_MESSAGE[access.block],
        access.block === "SHOP_NOT_VERIFIED" ? "SHOP_NOT_VERIFIED" : "PREORDER_DISABLED",
        403,
      );
    }
    // Une avance reste à rendre à un acheteur : pas de nouvelle précommande.
    await assertNoRefundDue(tx, conversation.shop.ownerUserId);
    if (product.status !== "ACTIVE" && product.status !== "SOLD") {
      throw shipDealError("Produit indisponible", "UNAVAILABLE");
    }
    if ((input.shippingCents ?? 0) > 0) {
      throw shipDealError(
        "Une précommande ne facture pas la livraison à l'avance : elle sera calculée quand le colis sera prêt",
        "SHIPPING_NOT_ALLOWED",
      );
    }
    if (input.estimatedReadyAt && input.estimatedReadyAt.getTime() <= Date.now()) {
      throw shipDealError("La date estimée doit être dans le futur", "BAD_ETA");
    }
  } else {
    if (product.status !== "ACTIVE" || product.quantity < 1) {
      throw shipDealError("Produit indisponible", "UNAVAILABLE");
    }
    if (product.quantity < qty) {
      throw shipDealError("Stock insuffisant", "INSUFFICIENT_STOCK");
    }
  }
  // Article à variantes : une variante est obligatoire, avec son prix et son stock.
  const variantRows = await tx.productVariant.findMany({
    where: { productId: product.id },
    select: { variantKey: true, priceCents: true, quantity: true },
  });
  const variant =
    preorder || variantRows.length || input.optionColor || input.optionSize
      ? validateVariant(product, input.optionColor, input.optionSize)
      : { optionColor: null, optionSize: null };
  const variantRow = variantRows.find(
    (row) => row.variantKey === variantKey(variant.optionColor, variant.optionSize),
  );
  if (!preorder && variantRows.length && (!variantRow || variantRow.quantity < qty)) {
    throw shipDealError("Stock insuffisant pour cette variante", "INSUFFICIENT_STOCK");
  }

  const amounts = computeShipDealAmounts({
    publicPriceCents: variantRow ? variantUnitPrice(product, variantRow).priceCents : product.priceCents,
    negotiatedCents: input.negotiatedCents,
    quantity: qty,
    shippingCents: preorder ? 0 : input.shippingCents,
  });

  const send = input.send !== false;
  const status: ShipDealStatus = send ? "PENDING" : "DRAFT";
  const token = generateShipDealToken();

  const deal = await tx.shipDeal.create({
    data: {
      token,
      conversationId: conversation.id,
      shopId: conversation.shopId,
      productId: product.id,
      sellerUserId: input.sellerUserId,
      buyerUserId: conversation.buyerId,
      publicPriceCents: amounts.publicPriceCents,
      negotiatedCents: amounts.negotiatedCents,
      quantity: amounts.quantity,
      discountCents: amounts.discountCents,
      discountPercent: amounts.discountPercent,
      shippingCents: amounts.shippingCents,
      totalCents: amounts.totalCents,
      currency: product.currency || "USD",
      note: input.note?.trim() || null,
      status,
      expiresAt: input.expiresAt ?? null,
      mode: preorder ? "PREORDER" : "IN_STOCK",
      optionColor: variant.optionColor,
      optionSize: variant.optionSize,
      estimatedReadyAt: preorder ? (input.estimatedReadyAt ?? null) : null,
    },
  });

  await tx.shipDealNegotiation.create({
    data: {
      shipDealId: deal.id,
      actorUserId: input.sellerUserId,
      actorRole: "SELLER" satisfies ShipDealActor,
      proposedCents: amounts.negotiatedCents,
      quantity: amounts.quantity,
      note: input.note?.trim() || null,
    },
  });

  await recordShipDealEvent(tx, {
    shipDealId: deal.id,
    type: "CREATED",
    actorUserId: input.sellerUserId,
    meta: {
      negotiatedCents: amounts.negotiatedCents,
      quantity: amounts.quantity,
    },
  });

  if (send) {
    await recordShipDealEvent(tx, {
      shipDealId: deal.id,
      type: "SENT",
      actorUserId: input.sellerUserId,
    });
    await postDealMessage(tx, {
      conversationId: conversation.id,
      senderId: input.sellerUserId,
      shipDealId: deal.id,
      body: chatCardBody(deal),
    });
  }

  return tx.shipDeal.findUniqueOrThrow({
    where: { id: deal.id },
    include: dealInclude(),
  });
}

export async function counterShipDeal(
  tx: Tx,
  input: {
    dealId: string;
    userId: string;
    proposedCents: number;
    quantity?: number;
    note?: string | null;
  },
) {
  const found = await tx.shipDeal.findUnique({
    where: { id: input.dealId },
    include: { shop: { select: { ownerUserId: true } } },
  });
  if (!found) throw shipDealError("Offre introuvable", "NOT_FOUND", 404);
  const expired = await markExpiredIfNeeded(tx, found);
  const deal =
    expired.status !== found.status
      ? await tx.shipDeal.findUniqueOrThrow({
          where: { id: found.id },
          include: { shop: { select: { ownerUserId: true } } },
        })
      : found;
  if (!OPEN_STATUSES.includes(deal.status) || deal.status === "DRAFT") {
    throw shipDealError("Offre non modifiable", "NOT_OPEN", 409);
  }

  const isBuyer = deal.buyerUserId === input.userId;
  const isSeller =
    deal.sellerUserId === input.userId ||
    deal.shop.ownerUserId === input.userId;
  if (!isBuyer && !isSeller) {
    throw shipDealError("Accès refusé", "FORBIDDEN", 403);
  }

  const qty = Math.max(1, Math.floor(input.quantity ?? deal.quantity));
  const amounts = computeShipDealAmounts({
    publicPriceCents: deal.publicPriceCents,
    negotiatedCents: input.proposedCents,
    quantity: qty,
    shippingCents: deal.shippingCents,
  });

  const actorRole: ShipDealActor = isBuyer ? "BUYER" : "SELLER";
  const nextStatus: ShipDealStatus = isBuyer ? "COUNTERED" : "PENDING";
  assertTransition(deal.status, nextStatus);

  const updated = await tx.shipDeal.update({
    where: { id: deal.id },
    data: {
      negotiatedCents: amounts.negotiatedCents,
      quantity: amounts.quantity,
      discountCents: amounts.discountCents,
      discountPercent: amounts.discountPercent,
      totalCents: amounts.totalCents,
      note: input.note?.trim() || deal.note,
      status: nextStatus,
    },
  });

  await tx.shipDealNegotiation.create({
    data: {
      shipDealId: deal.id,
      actorUserId: input.userId,
      actorRole,
      proposedCents: amounts.negotiatedCents,
      quantity: amounts.quantity,
      note: input.note?.trim() || null,
    },
  });

  await recordShipDealEvent(tx, {
    shipDealId: deal.id,
    type: "COUNTERED",
    actorUserId: input.userId,
    meta: { proposedCents: amounts.negotiatedCents, by: actorRole },
  });

  if (isSeller) {
    await recordShipDealEvent(tx, {
      shipDealId: deal.id,
      type: "SENT",
      actorUserId: input.userId,
    });
    await postDealMessage(tx, {
      conversationId: deal.conversationId,
      senderId: input.userId,
      shipDealId: deal.id,
      body: chatCardBody(updated),
    });
  } else {
    await postDealMessage(tx, {
      conversationId: deal.conversationId,
      senderId: input.userId,
      shipDealId: deal.id,
      body: [
        "Contre-proposition ShopDeal",
        `Proposition : ${formatMoney(amounts.negotiatedCents, parseCurrency(deal.currency))}`,
        input.note?.trim() || "",
      ]
        .filter(Boolean)
        .join("\n"),
    });
  }

  return tx.shipDeal.findUniqueOrThrow({
    where: { id: deal.id },
    include: dealInclude(),
  });
}

export async function rejectShipDeal(
  tx: Tx,
  input: { dealId: string; userId: string },
) {
  let deal = await tx.shipDeal.findUnique({ where: { id: input.dealId } });
  if (!deal) throw shipDealError("Offre introuvable", "NOT_FOUND", 404);
  deal = await markExpiredIfNeeded(tx, deal);
  if (deal.buyerUserId !== input.userId && deal.sellerUserId !== input.userId) {
    throw shipDealError("Accès refusé", "FORBIDDEN", 403);
  }
  assertTransition(deal.status, "REJECTED");
  const updated = await tx.shipDeal.update({
    where: { id: deal.id },
    data: { status: "REJECTED" },
  });
  await recordShipDealEvent(tx, {
    shipDealId: deal.id,
    type: "REJECTED",
    actorUserId: input.userId,
  });
  return updated;
}

export async function cancelShipDeal(
  tx: Tx,
  input: { dealId: string; sellerUserId: string },
) {
  const deal = await tx.shipDeal.findUnique({
    where: { id: input.dealId },
    include: { shop: { select: { ownerUserId: true } } },
  });
  if (!deal) throw shipDealError("Offre introuvable", "NOT_FOUND", 404);
  await assertSellerOfDeal(input.sellerUserId, deal);
  if (deal.status === "PAID") {
    throw shipDealError("Offre déjà payée", "ALREADY_PAID", 409);
  }
  if (deal.status === "CANCELLED") return deal;
  assertTransition(deal.status, "CANCELLED");
  const updated = await tx.shipDeal.update({
    where: { id: deal.id },
    data: { status: "CANCELLED", cancelledAt: new Date() },
  });
  await recordShipDealEvent(tx, {
    shipDealId: deal.id,
    type: "CANCELLED",
    actorUserId: input.sellerUserId,
  });
  await postDealMessage(tx, {
    conversationId: deal.conversationId,
    senderId: input.sellerUserId,
    shipDealId: deal.id,
    body: "ShopDeal annulé par le vendeur. Le lien de paiement n’est plus valide.",
  });
  return updated;
}

export async function checkoutShipDeal(
  tx: Tx,
  input: {
    token: string;
    buyerId: string;
    fulfillmentType: "PICKUP" | "DELIVERY";
    deliveryCity?: string | null;
    deliveryAddress?: string | null;
    deliveryCommune?: string | null;
    deliveryQuartier?: string | null;
    deliveryAvenue?: string | null;
    deliveryParcelle?: string | null;
    deliveryLat?: number | null;
    deliveryLng?: number | null;
    contactPhone: string;
    checkoutId?: string;
  },
) {
  const dealIncludeCheckout = {
    product: true,
    shop: { select: { id: true, name: true, ownerUserId: true, isActive: true, businessType: TYPE_ACTIVE } },
  } as const;

  let deal = await tx.shipDeal.findUnique({
    where: { token: input.token },
    include: dealIncludeCheckout,
  });
  if (!deal) throw shipDealError("Offre introuvable", "NOT_FOUND", 404);

  await assertBuyerOfDeal(input.buyerId, deal);
  const expiredRow = await markExpiredIfNeeded(tx, deal);
  if (expiredRow.status !== deal.status) {
    deal = await tx.shipDeal.findUniqueOrThrow({
      where: { id: deal.id },
      include: dealIncludeCheckout,
    });
  }

  if (deal.status === "PAID" || deal.orderId) {
    throw shipDealError("Offre déjà payée", "ALREADY_PAID", 409);
  }
  if (deal.status === "CANCELLED") {
    throw shipDealError("Offre annulée", "CANCELLED", 409);
  }
  if (deal.status === "REJECTED") {
    throw shipDealError("Offre refusée", "REJECTED", 409);
  }
  if (deal.status === "EXPIRED" || isExpired(deal)) {
    throw shipDealError("Offre expirée", "EXPIRED", 410);
  }
  if (!PAYABLE_STATUSES.includes(deal.status)) {
    throw shipDealError("Offre non payable", "NOT_PAYABLE", 409);
  }
  if (!isShopOpen(deal.shop)) {
    throw shipDealError(SHOP_NOT_SELLING_MESSAGE, SHOP_CLOSED_CODE, 409);
  }

  if (
    deal.mode !== "PREORDER" &&
    (deal.product.quantity < deal.quantity || deal.product.status !== "ACTIVE")
  ) {
    throw shipDealError("Stock insuffisant", "INSUFFICIENT_STOCK", 409);
  }

  // Montants figés côté offre — jamais depuis le body client
  const productLineCents = deal.negotiatedCents * deal.quantity;
  const expectedTotal = productLineCents + deal.shippingCents;
  if (expectedTotal !== deal.totalCents) {
    throw shipDealError("Incohérence montant offre", "AMOUNT_MISMATCH", 500);
  }

  if (deal.status !== "ACCEPTED") {
    assertTransition(deal.status, "ACCEPTED");
    deal = await tx.shipDeal.update({
      where: { id: deal.id },
      data: { status: "ACCEPTED", acceptedAt: new Date() },
      include: dealIncludeCheckout,
    });
    await recordShipDealEvent(tx, {
      shipDealId: deal.id,
      type: "ACCEPTED",
      actorUserId: input.buyerId,
    });
  }

  if (deal.mode === "PREORDER") {
    // ShipDeal 2.0 : le produit est payé maintenant ; pas de commande ni de
    // stock tant que le colis n'est pas prêt (voir shipdeal-preorder).
    assertTransition("ACCEPTED", "PAID");
    const pre = await payPreorder(tx, { deal, buyerId: input.buyerId });
    await recordShipDealEvent(tx, {
      shipDealId: deal.id,
      type: "PAID",
      actorUserId: input.buyerId,
      meta: {
        preorder: true,
        paymentId: pre.payment.id,
        totalCents: pre.payment.amountCents,
      },
    });
    await postDealMessage(tx, {
      conversationId: deal.conversationId,
      senderId: input.buyerId,
      shipDealId: deal.id,
      body: `Précommande ShopDeal payée · ${formatMoney(pre.payment.amountCents, parseCurrency(deal.currency))}`,
    });
    const paidDeal = await tx.shipDeal.findUniqueOrThrow({
      where: { id: deal.id },
      include: dealInclude(),
    });
    return {
      deal: paidDeal,
      order: null,
      balanceCents: pre.balanceCents,
      handover: null,
      notices: pre.notices,
    };
  }

  const paymentRow = await tx.shipDealPayment.create({
    data: {
      shipDealId: deal.id,
      kind: "PRODUCT",
      amountCents: deal.totalCents,
      currency: deal.currency,
      status: "INITIATED",
      paymentRef: `shipdeal:${deal.id}`,
      idempotencyKey: `shipdeal:${deal.id}:product`,
    },
  });

  const handover = await createShopHandover(tx, input.buyerId, deal.shopId);
  const checkoutId = input.checkoutId ?? `shipdeal:${deal.id}`;

  // En cas d'échec, toute la transaction est annulée : la route enregistre
  // la tentative échouée à part (recordFailedShipDealPayment).
  const purchased = await purchaseProduct(
      tx,
      input.buyerId,
      deal.productId,
      {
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
        // Variante négociée : sur la commande, et prise sur son stock.
        optionColor: deal.optionColor,
        optionSize: deal.optionSize,
      },
      {
        handoverId: handover.id,
        checkoutId,
        paymentRef: `PAY:${checkoutId}`,
        productCentsOverride: productLineCents,
        quantity: deal.quantity,
        shippingCents: deal.shippingCents,
        skipShippingQuote: true,
        compareAtCentsOverride: deal.publicPriceCents * deal.quantity,
        skipCatalogPromo: true,
      },
    );

  assertTransition("ACCEPTED", "PAID");
  const paid = await tx.shipDeal.update({
    where: { id: deal.id },
    data: {
      status: "PAID",
      paidAt: new Date(),
      orderId: purchased.order.id,
    },
    include: dealInclude(),
  });

  await tx.shipDealPayment.update({
    where: { id: paymentRow.id },
    data: {
      status: "SUCCESS",
      orderId: purchased.order.id,
      paymentRef: `PAY:${checkoutId}:${purchased.order.id}`,
    },
  });

  await recordShipDealEvent(tx, {
    shipDealId: deal.id,
    type: "PAID",
    actorUserId: input.buyerId,
    meta: { orderId: purchased.order.id, totalCents: deal.totalCents },
  });

  await postDealMessage(tx, {
    conversationId: deal.conversationId,
    senderId: input.buyerId,
    shipDealId: deal.id,
    body: `ShopDeal payé · ${formatMoney(deal.totalCents, parseCurrency(deal.currency))} · commande ${purchased.order.id.slice(0, 8)}`,
  });

  return {
    deal: paid,
    order: purchased.order,
    balanceCents: purchased.balanceCents,
    handover,
    notices: [] as PreorderNotice[],
  };
}

/**
 * Trace une tentative de paiement échouée (solde insuffisant, stock…).
 * Écrite hors de la transaction de paiement, qui elle est annulée.
 */
export async function recordFailedShipDealPayment(input: {
  token: string;
  buyerId: string;
  reason: string;
}) {
  try {
    const deal = await withDbRetry(() =>
      prisma.shipDeal.findUnique({
        where: { token: input.token },
        select: {
          id: true,
          buyerUserId: true,
          status: true,
          mode: true,
          totalCents: true,
          negotiatedCents: true,
          quantity: true,
          currency: true,
        },
      }),
    );
    if (!deal || deal.buyerUserId !== input.buyerId || deal.status === "PAID") {
      return;
    }
    await withDbRetry(() =>
      prisma.shipDealPayment.create({
        data: {
          shipDealId: deal.id,
          kind: "PRODUCT",
          amountCents:
            deal.mode === "PREORDER"
              ? deal.negotiatedCents * deal.quantity
              : deal.totalCents,
          currency: deal.currency,
          status: "FAILED",
          failureReason: input.reason.slice(0, 300),
        },
      }),
    );
  } catch (error) {
    console.error("[shipdeals] failed payment trace", error);
  }
}
