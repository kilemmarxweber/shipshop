/**
 * ShipDeal 2.0 — précommande : paiement anticipé, approvisionnement,
 * réception, attribution, colis prêt, retrait / livraison, annulation.
 *
 * Toutes les fonctions prennent une transaction Prisma : l'appelant
 * (route API) l'ouvre, et envoie les notifications retournées
 * (`notices`) seulement après validation (`sendPreorderNotices`).
 *
 * Règles clés :
 * - le prix payé vient de l'offre figée, jamais du catalogue ;
 * - les unités reçues pour des précommandes ne passent jamais par
 *   Product.quantity (stock libre) ;
 * - une unité n'est attribuée qu'à une précommande payée du même produit et
 *   de la même variante (contrainte SQL en plus du contrôle ici) ;
 * - la livraison est payée à part, jamais le produit deux fois.
 */
import type {
  FulfillmentType,
  Prisma,
  Product,
  ShipDeal,
  ShipDealFulfillment,
  ShipDealSupply,
  ShipDealSupplyStatus,
} from "@/generated/prisma/client";
import { composeAddress } from "@/lib/address";
import { debitBuyerWallet } from "@/lib/checkout";
import { OWN_PRODUCT_MESSAGE } from "@/lib/own-product";
import { recordFunnelEvent } from "@/lib/commerce-funnel";
import { findBestCourier } from "@/lib/courier-match";
import { courierNote as courierAssignNote } from "@/lib/delivery/event-note";
import { buildHandoverQrPayload } from "@/lib/handover";
import { deliveryCents, formatMoney, parseCurrency, shopFxRates, walletCents } from "@/lib/money";
import { lockWallet } from "@/lib/payments/ledger";
import { quoteShipping } from "@/lib/shipping";
import { createShopHandover } from "@/lib/shop-handover";
import { applyBucketDelta } from "@/lib/wallet-buckets";
import { trustWords } from "@/lib/business/shop-words";
import { paySellerAdvance, reclaimSellerAdvance } from "./advance";
import {
  addEvent,
  currentStage,
  lockShipDeal,
  lockSupply,
  moveStage,
  preorderError,
  releaseAllAllocations,
  type Tx,
} from "./core";
import { loadPreorderAccess, PREORDER_BLOCK_MESSAGE } from "./flags";
import { formatEta, type PreorderNotice } from "./notify";
import {
  assertNoRefundDue,
  reactivateSellerShopsIfClear,
  refundDueDeadlineFrom,
  suspendSellerShops,
} from "./refund-due";
import {
  ALLOCATABLE_STAGES,
  canDeclareReady,
  isCancellableStage,
  stageForAllocation,
  type PreorderStage,
} from "./stages";
import { variantKey } from "./variant";
import { restock } from "@/lib/variants/variants.server";

export const OPEN_SUPPLY_STATUSES: ShipDealSupplyStatus[] = [
  "PLANNED",
  "ORDERED",
  "IN_TRANSIT",
  "PARTIALLY_RECEIVED",
];

const ACTIVE_FULFILLMENT = ["REQUESTED", "QUOTED", "CONFIRMED"] as const;

type Notices = PreorderNotice[];

// ─── Variantes ───────────────────────────────────────────────────────

/**
 * Variante exacte commandable : si le produit propose des couleurs / tailles,
 * il faut en choisir une de la liste (orthographe du catalogue conservée).
 */
export function validateVariant(
  product: Pick<Product, "colors" | "sizes">,
  color?: string | null,
  size?: string | null,
) {
  const pick = (
    list: string[],
    value: string | null | undefined,
    label: string,
  ) => {
    const wanted = value?.trim() || null;
    if (!list.length) {
      if (wanted) {
        throw preorderError(`Ce produit n'a pas de ${label}`, "BAD_VARIANT");
      }
      return null;
    }
    if (!wanted) {
      throw preorderError(`Choisissez une ${label}`, "VARIANT_REQUIRED");
    }
    const match = list.find(
      (entry) => variantKey(entry, null) === variantKey(wanted, null),
    );
    if (!match) {
      throw preorderError(`${label} inconnue pour ce produit`, "BAD_VARIANT");
    }
    return match;
  };
  return {
    optionColor: pick(product.colors, color, "couleur"),
    optionSize: pick(product.sizes, size, "taille"),
  };
}

// ─── Paiement de la précommande ──────────────────────────────────────

/**
 * Paie le prix du produit d'une précommande ACCEPTÉE (statut vérifié par
 * l'appelant). Débit du portefeuille de l'acheteur, puis avance du prix net
 * au vendeur vérifié pour préparer la commande (`advance.ts`).
 * Aucune commande, aucun mouvement de stock à ce stade.
 */
export async function payPreorder(
  tx: Tx,
  input: {
    deal: ShipDeal & { product: Product };
    buyerId: string;
  },
) {
  const { deal, buyerId } = input;
  const shop = await tx.shop.findUniqueOrThrow({ where: { id: deal.shopId } });
  // Revérifié au paiement : la boutique a pu perdre sa vérification depuis l'offre.
  const access = await loadPreorderAccess(tx, shop);
  if (access.block) {
    throw preorderError(
      PREORDER_BLOCK_MESSAGE[access.block],
      access.block === "SHOP_NOT_VERIFIED" ? "SHOP_NOT_VERIFIED" : "PREORDER_DISABLED",
      403,
    );
  }
  if (shop.ownerUserId && shop.ownerUserId === buyerId) {
    throw preorderError(OWN_PRODUCT_MESSAGE, "SELF_PURCHASE", 403);
  }
  // Vendeur qui doit encore rendre une avance : pas de nouvelle avance.
  await assertNoRefundDue(tx, shop.ownerUserId, "buyer");
  if (deal.product.status !== "ACTIVE" && deal.product.status !== "SOLD") {
    throw preorderError("Produit indisponible", "UNAVAILABLE", 409);
  }
  if (deal.shippingCents !== 0) {
    throw preorderError(
      "Une précommande ne facture pas la livraison à l'avance",
      "SHIPPING_NOT_ALLOWED",
      409,
    );
  }
  // Verrou de ligne : un second paiement simultané attend ici, puis voit PAID.
  const locked = await lockShipDeal(tx, deal.id);
  const already = await tx.shipDealPayment.findFirst({
    where: { shipDealId: deal.id, kind: "PRODUCT", status: "SUCCESS" },
  });
  if (already || locked.status === "PAID" || locked.stage) {
    throw preorderError("Précommande déjà payée", "ALREADY_PAID", 409);
  }

  const productLineCents = deal.negotiatedCents * deal.quantity;
  const currency = parseCurrency(deal.currency);
  const paymentRef = `SHIPDEAL:${deal.id}:PRODUCT`;
  const debit = await debitBuyerWallet(tx, {
    buyerId,
    currency,
    shopFx: shopFxRates(shop),
    totalCents: productLineCents,
    fxRef: `FX-${deal.productId.slice(0, 8)}`,
    paymentRef,
    metadata: {
      shipDealId: deal.id,
      productId: deal.productId,
      shopId: deal.shopId,
      productCents: productLineCents,
      shippingCents: 0,
      quantity: deal.quantity,
      currency,
      preorder: true,
      escrow: true,
      optionColor: deal.optionColor,
      optionSize: deal.optionSize,
    },
  });

  const payment = await tx.shipDealPayment.create({
    data: {
      shipDealId: deal.id,
      kind: "PRODUCT",
      amountCents: productLineCents,
      currency: deal.currency,
      status: "SUCCESS",
      paymentRef,
      // une seule ligne « produit payé » par précommande, quelle que soit la
      // clé d'idempotence envoyée par le client
      idempotencyKey: `shipdeal:${deal.id}:product`,
    },
  });

  // Boutique vérifiée (contrôlé plus haut) : le prix net est versé tout de
  // suite au vendeur pour qu'il prépare la commande.
  await paySellerAdvance(tx, locked, shop);

  const vk = variantKey(deal.optionColor, deal.optionSize);
  const openSupply = await tx.shipDealSupply.findFirst({
    where: {
      productId: deal.productId,
      variantKey: vk,
      status: { in: OPEN_SUPPLY_STATUSES },
    },
    orderBy: { createdAt: "asc" },
  });
  const now = new Date();
  const paid = await tx.shipDeal.update({
    where: { id: deal.id },
    data: {
      status: "PAID",
      paidAt: now,
      stage: openSupply ? "SUPPLYING" : "SUPPLY_PENDING",
      stageAt: now,
      supplyId: openSupply?.id ?? null,
      estimatedReadyAt: deal.estimatedReadyAt ?? openSupply?.estimatedAt ?? null,
    },
  });
  if (openSupply) {
    await addEvent(tx, {
      shipDealId: deal.id,
      type: "SUPPLY_STARTED",
      meta: { supplyId: openSupply.id, auto: true },
    });
  }
  await recordFunnelEvent(tx, {
    kind: "PURCHASE",
    productId: deal.productId,
    userId: buyerId,
    source: "shipdeal_preorder",
  });

  const notices: Notices = [
    { dealId: deal.id, kind: "paid", to: "buyer" },
    { dealId: deal.id, kind: "newPreorder", to: "seller" },
  ];
  // Unités déjà reçues et libres sur ce lot : attribution immédiate.
  if (openSupply) {
    const auto = await allocateSupply(tx, { supplyId: openSupply.id });
    notices.push(...auto.notices);
  }
  const fresh = await tx.shipDeal.findUniqueOrThrow({ where: { id: paid.id } });
  return { deal: fresh, payment, balanceCents: debit.newBalance, notices };
}

// ─── Approvisionnement ───────────────────────────────────────────────

async function linkDealsToSupply(
  tx: Tx,
  supply: ShipDealSupply,
  input: { actorUserId: string; dealIds?: string[] },
) {
  const candidates = await tx.shipDeal.findMany({
    where: {
      productId: supply.productId,
      mode: "PREORDER",
      status: "PAID",
      stage: "SUPPLY_PENDING",
      ...(input.dealIds ? { id: { in: input.dealIds } } : {}),
    },
    orderBy: [{ paidAt: "asc" }, { createdAt: "asc" }],
  });
  const eligible = candidates.filter(
    (d) => variantKey(d.optionColor, d.optionSize) === supply.variantKey,
  );
  if (input.dealIds) {
    const ok = new Set(eligible.map((d) => d.id));
    const bad = input.dealIds.filter((id) => !ok.has(id));
    if (bad.length) {
      throw preorderError(
        "Certaines précommandes ne correspondent pas à ce lot (produit, variante ou étape)",
        "NOT_LINKABLE",
        409,
      );
    }
  }
  const notices: Notices = [];
  let covered = 0;
  const linked: string[] = [];
  for (const deal of eligible) {
    // Sans sélection explicite : FIFO jusqu'à couvrir la quantité attendue
    if (!input.dealIds && covered >= supply.expectedQty) break;
    const locked = await lockShipDeal(tx, deal.id);
    if (locked.stage !== "SUPPLY_PENDING") continue;
    await moveStage(tx, locked, "SUPPLYING", "SELLER", {
      actorUserId: input.actorUserId,
      event: "SUPPLY_STARTED",
      meta: { supplyId: supply.id, estimatedAt: supply.estimatedAt?.toISOString() ?? null },
      data: {
        supply: { connect: { id: supply.id } },
        estimatedReadyAt: supply.estimatedAt ?? locked.estimatedReadyAt,
      },
    });
    covered += locked.quantity - locked.allocatedQty;
    linked.push(locked.id);
    notices.push({ dealId: locked.id, kind: "supply", to: "buyer", keySuffix: supply.id });
  }
  return { linked, notices };
}

export async function createSupply(
  tx: Tx,
  input: {
    shopId: string;
    actorUserId: string;
    productId: string;
    optionColor?: string | null;
    optionSize?: string | null;
    expectedQty: number;
    supplierName?: string | null;
    supplierRef?: string | null;
    note?: string | null;
    estimatedAt?: Date | null;
    /** ORDERED = approvisionnement lancé tout de suite */
    status?: "PLANNED" | "ORDERED";
    /** Précommandes à couvrir ; vide = FIFO automatique */
    dealIds?: string[];
  },
) {
  const product = await tx.product.findUnique({ where: { id: input.productId } });
  if (!product || product.shopId !== input.shopId) {
    throw preorderError("Produit introuvable dans ce Business", "BAD_PRODUCT", 404);
  }
  const expectedQty = Math.floor(input.expectedQty);
  if (!Number.isFinite(expectedQty) || expectedQty < 1) {
    throw preorderError("Quantité attendue invalide", "BAD_QTY");
  }
  const variant = validateVariant(product, input.optionColor, input.optionSize);
  const status = input.status ?? "ORDERED";
  const supply = await tx.shipDealSupply.create({
    data: {
      shopId: input.shopId,
      productId: product.id,
      optionColor: variant.optionColor,
      optionSize: variant.optionSize,
      variantKey: variantKey(variant.optionColor, variant.optionSize),
      supplierName: input.supplierName?.trim() || null,
      supplierRef: input.supplierRef?.trim() || null,
      note: input.note?.trim() || null,
      expectedQty,
      status,
      estimatedAt: input.estimatedAt ?? null,
      createdByUserId: input.actorUserId,
      startedAt: status === "ORDERED" ? new Date() : null,
    },
  });
  const linked = await linkDealsToSupply(tx, supply, input);
  return { supply, linkedDealIds: linked.linked, notices: linked.notices };
}

const SUPPLY_NEXT: Partial<Record<ShipDealSupplyStatus, ShipDealSupplyStatus[]>> = {
  PLANNED: ["ORDERED", "IN_TRANSIT"],
  ORDERED: ["IN_TRANSIT"],
};

export async function updateSupply(
  tx: Tx,
  input: {
    supplyId: string;
    shopId: string;
    actorUserId: string;
    status?: "ORDERED" | "IN_TRANSIT" | "CANCELLED";
    estimatedAt?: Date | null;
    delayReason?: string | null;
    expectedQty?: number;
    supplierName?: string | null;
    supplierRef?: string | null;
    note?: string | null;
    /** Rattacher d'autres précommandes en attente */
    linkDealIds?: string[];
  },
) {
  const supply = await lockSupply(tx, input.supplyId);
  if (supply.shopId !== input.shopId) {
    throw preorderError("Lot introuvable", "NOT_FOUND", 404);
  }
  if (supply.status === "CANCELLED") {
    throw preorderError("Lot annulé", "SUPPLY_CANCELLED", 409);
  }
  const notices: Notices = [];
  const data: Prisma.ShipDealSupplyUncheckedUpdateInput = {};

  if (input.status === "CANCELLED") {
    if (supply.receivedQty > 0) {
      throw preorderError(
        "Des unités ont déjà été reçues : le lot ne peut plus être annulé",
        "SUPPLY_HAS_RECEIPTS",
        409,
      );
    }
    data.status = "CANCELLED";
    data.closedAt = new Date();
    const linked = await tx.shipDeal.findMany({ where: { supplyId: supply.id } });
    for (const deal of linked) {
      const locked = await lockShipDeal(tx, deal.id);
      if (locked.stage === "SUPPLYING") {
        await moveStage(tx, locked, "SUPPLY_PENDING", "SELLER", {
          actorUserId: input.actorUserId,
          event: "MESSAGE",
          meta: { supplyCancelled: supply.id },
          data: { supply: { disconnect: true } },
        });
      } else {
        await tx.shipDeal.update({ where: { id: locked.id }, data: { supplyId: null } });
      }
    }
    const updated = await tx.shipDealSupply.update({ where: { id: supply.id }, data });
    return { supply: updated, notices };
  }

  if (input.status) {
    if (!SUPPLY_NEXT[supply.status]?.includes(input.status)) {
      throw preorderError(
        "Ce lot ne peut pas passer à cette étape : actualisez la page",
        "INVALID_SUPPLY_STATUS",
        409,
      );
    }
    data.status = input.status;
    if (!supply.startedAt) data.startedAt = new Date();
  }
  if (input.expectedQty != null) {
    const qty = Math.floor(input.expectedQty);
    if (!Number.isFinite(qty) || qty < 1) {
      throw preorderError("Quantité attendue invalide", "BAD_QTY");
    }
    data.expectedQty = qty;
    if (supply.status === "PARTIALLY_RECEIVED" || supply.status === "RECEIVED") {
      data.status = supply.receivedQty >= qty ? "RECEIVED" : "PARTIALLY_RECEIVED";
    }
  }
  if (input.supplierName !== undefined) data.supplierName = input.supplierName?.trim() || null;
  if (input.supplierRef !== undefined) data.supplierRef = input.supplierRef?.trim() || null;
  if (input.note !== undefined) data.note = input.note?.trim() || null;

  const etaChanged =
    input.estimatedAt !== undefined &&
    (input.estimatedAt?.getTime() ?? null) !== (supply.estimatedAt?.getTime() ?? null);
  if (etaChanged) {
    const isDelay = Boolean(
      supply.estimatedAt &&
        input.estimatedAt &&
        input.estimatedAt.getTime() > supply.estimatedAt.getTime(),
    );
    const history = Array.isArray(supply.etaHistory) ? supply.etaHistory : [];
    data.estimatedAt = input.estimatedAt ?? null;
    data.etaHistory = [
      ...history,
      {
        at: new Date().toISOString(),
        from: supply.estimatedAt?.toISOString() ?? null,
        to: input.estimatedAt?.toISOString() ?? null,
        reason: input.delayReason?.trim() || null,
        byUserId: input.actorUserId,
      },
    ];
    const deals = await tx.shipDeal.findMany({
      where: {
        supplyId: supply.id,
        stage: { in: ["SUPPLY_PENDING", "SUPPLYING", "PARTIALLY_RECEIVED"] },
      },
    });
    for (const deal of deals) {
      await tx.shipDeal.update({
        where: { id: deal.id },
        data: {
          estimatedReadyAt: input.estimatedAt ?? null,
          ...(isDelay
            ? { delayedAt: new Date(), delayReason: input.delayReason?.trim() || null }
            : {}),
        },
      });
      await addEvent(tx, {
        shipDealId: deal.id,
        type: isDelay ? "SUPPLY_DELAYED" : "ETA_UPDATED",
        actorUserId: input.actorUserId,
        meta: {
          supplyId: supply.id,
          from: supply.estimatedAt?.toISOString() ?? null,
          to: input.estimatedAt?.toISOString() ?? null,
          reason: input.delayReason?.trim() || null,
        },
      });
      notices.push({
        dealId: deal.id,
        kind: "delay",
        to: "buyer",
        keySuffix: String(input.estimatedAt?.getTime() ?? "none"),
        vars: { reason: input.delayReason?.trim() || "" },
      });
    }
  }

  const updated = await tx.shipDealSupply.update({ where: { id: supply.id }, data });
  if (input.linkDealIds?.length) {
    const linked = await linkDealsToSupply(tx, updated, {
      actorUserId: input.actorUserId,
      dealIds: input.linkDealIds,
    });
    notices.push(...linked.notices);
  }
  return { supply: updated, notices };
}

// ─── Réception physique ──────────────────────────────────────────────

async function applyVerifiedUnits(
  tx: Tx,
  supply: ShipDealSupply,
  receiptId: string,
  input: { acceptedQty: number; damagedQty: number; actorUserId: string },
) {
  await tx.shipDealSupply.update({
    where: { id: supply.id },
    data: {
      acceptedQty: { increment: input.acceptedQty },
      damagedQty: { increment: input.damagedQty },
    },
  });
  const base = {
    shopId: supply.shopId,
    productId: supply.productId,
    optionColor: supply.optionColor,
    optionSize: supply.optionSize,
    variantKey: supply.variantKey,
    supplyId: supply.id,
    receiptId,
    actorUserId: input.actorUserId,
  };
  if (input.acceptedQty > 0) {
    await tx.stockMovement.create({
      data: {
        ...base,
        kind: "PREORDER_RECEIPT",
        pool: "RESERVED",
        quantity: input.acceptedQty,
        note: "Unités reçues et contrôlées pour précommandes",
        idempotencyKey: `receipt:${receiptId}:accepted`,
      },
    });
  }
  if (input.damagedQty > 0) {
    await tx.stockMovement.create({
      data: {
        ...base,
        kind: "PREORDER_DAMAGED",
        pool: "DAMAGED",
        quantity: input.damagedQty,
        note: "Unités endommagées à la réception",
        idempotencyKey: `receipt:${receiptId}:damaged`,
      },
    });
  }
}

function checkReceiptQty(input: {
  receivedQty: number;
  acceptedQty?: number | null;
  damagedQty?: number | null;
  missingQty?: number | null;
}) {
  const values = [input.receivedQty, input.acceptedQty ?? 0, input.damagedQty ?? 0, input.missingQty ?? 0];
  if (values.some((v) => !Number.isInteger(v) || v < 0)) {
    throw preorderError("Quantités invalides", "BAD_QTY");
  }
  if ((input.acceptedQty ?? 0) + (input.damagedQty ?? 0) > input.receivedQty) {
    throw preorderError(
      "Acceptées + endommagées ne peuvent pas dépasser les unités reçues",
      "BAD_QTY",
    );
  }
  if (input.receivedQty === 0 && (input.missingQty ?? 0) === 0) {
    throw preorderError("Rien à enregistrer", "BAD_QTY");
  }
}

/**
 * Enregistre une réception (partielle ou complète). Avec `acceptedQty`,
 * le contrôle est fait en même temps et les unités acceptées sont
 * attribuées tout de suite aux précommandes en attente (FIFO).
 * La même `idempotencyKey` ne crée jamais deux réceptions.
 */
export async function recordReceipt(
  tx: Tx,
  input: {
    supplyId: string;
    shopId: string;
    actorUserId: string;
    idempotencyKey: string;
    receivedQty: number;
    acceptedQty?: number | null;
    damagedQty?: number | null;
    missingQty?: number | null;
    note?: string | null;
    photos?: string[];
  },
) {
  const existing = await tx.shipDealReceipt.findUnique({
    where: { idempotencyKey: input.idempotencyKey },
  });
  if (existing) {
    if (existing.supplyId !== input.supplyId) {
      throw preorderError("Clé de réception déjà utilisée", "IDEMPOTENCY_CONFLICT", 409);
    }
    return { receipt: existing, replayed: true, allocated: 0, notices: [] as Notices };
  }
  const supply = await lockSupply(tx, input.supplyId);
  if (supply.shopId !== input.shopId) throw preorderError("Lot introuvable", "NOT_FOUND", 404);
  if (supply.status === "CANCELLED") {
    throw preorderError("Lot annulé", "SUPPLY_CANCELLED", 409);
  }
  checkReceiptQty(input);
  const verified = input.acceptedQty != null;
  const acceptedQty = verified ? (input.acceptedQty ?? 0) : 0;
  const damagedQty = verified ? (input.damagedQty ?? 0) : 0;
  const now = new Date();
  const receipt = await tx.shipDealReceipt.create({
    data: {
      supplyId: supply.id,
      receivedQty: input.receivedQty,
      acceptedQty,
      damagedQty,
      missingQty: input.missingQty ?? 0,
      status: verified ? "VERIFIED" : "PENDING_CHECK",
      note: input.note?.trim() || null,
      photos: (input.photos ?? []).slice(0, 8),
      receivedByUserId: input.actorUserId,
      receivedAt: now,
      verifiedByUserId: verified ? input.actorUserId : null,
      verifiedAt: verified ? now : null,
      idempotencyKey: input.idempotencyKey,
    },
  });
  const totalReceived = supply.receivedQty + input.receivedQty;
  await tx.shipDealSupply.update({
    where: { id: supply.id },
    data: {
      receivedQty: totalReceived,
      status: totalReceived >= supply.expectedQty ? "RECEIVED" : "PARTIALLY_RECEIVED",
      startedAt: supply.startedAt ?? now,
    },
  });
  if (!verified) {
    return { receipt, replayed: false, allocated: 0, notices: [] as Notices };
  }
  await applyVerifiedUnits(tx, supply, receipt.id, {
    acceptedQty,
    damagedQty,
    actorUserId: input.actorUserId,
  });
  const allocation = await allocateSupply(tx, {
    supplyId: supply.id,
    actorUserId: input.actorUserId,
  });
  return {
    receipt,
    replayed: false,
    allocated: allocation.allocated,
    notices: allocation.notices,
  };
}

/** Contrôle d'une réception en attente : unités acceptées / endommagées. */
export async function verifyReceipt(
  tx: Tx,
  input: {
    receiptId: string;
    shopId: string;
    actorUserId: string;
    acceptedQty: number;
    damagedQty?: number;
    missingQty?: number;
    note?: string | null;
  },
) {
  const found = await tx.shipDealReceipt.findUnique({ where: { id: input.receiptId } });
  if (!found) throw preorderError("Réception introuvable", "NOT_FOUND", 404);
  const supply = await lockSupply(tx, found.supplyId);
  if (supply.shopId !== input.shopId) throw preorderError("Réception introuvable", "NOT_FOUND", 404);
  const receipt = await tx.shipDealReceipt.findUniqueOrThrow({ where: { id: found.id } });
  if (receipt.status !== "PENDING_CHECK") {
    throw preorderError("Réception déjà contrôlée", "ALREADY_VERIFIED", 409);
  }
  checkReceiptQty({
    receivedQty: receipt.receivedQty,
    acceptedQty: input.acceptedQty,
    damagedQty: input.damagedQty ?? 0,
    missingQty: input.missingQty ?? receipt.missingQty,
  });
  const updated = await tx.shipDealReceipt.update({
    where: { id: receipt.id },
    data: {
      status: "VERIFIED",
      acceptedQty: input.acceptedQty,
      damagedQty: input.damagedQty ?? 0,
      missingQty: input.missingQty ?? receipt.missingQty,
      note: input.note?.trim() || receipt.note,
      verifiedByUserId: input.actorUserId,
      verifiedAt: new Date(),
    },
  });
  await applyVerifiedUnits(tx, supply, receipt.id, {
    acceptedQty: input.acceptedQty,
    damagedQty: input.damagedQty ?? 0,
    actorUserId: input.actorUserId,
  });
  const allocation = await allocateSupply(tx, {
    supplyId: supply.id,
    actorUserId: input.actorUserId,
  });
  return { receipt: updated, allocated: allocation.allocated, notices: allocation.notices };
}

// ─── Attribution ─────────────────────────────────────────────────────

async function allocateUnits(
  tx: Tx,
  supply: ShipDealSupply,
  dealId: string,
  maxUnits: number,
  ctx: { actorUserId?: string | null; autoReady: boolean; notices: Notices },
) {
  const deal = await lockShipDeal(tx, dealId);
  if (
    deal.mode !== "PREORDER" ||
    deal.status !== "PAID" ||
    !deal.stage ||
    !ALLOCATABLE_STAGES.has(deal.stage as PreorderStage)
  ) {
    return 0;
  }
  if (
    deal.productId !== supply.productId ||
    variantKey(deal.optionColor, deal.optionSize) !== supply.variantKey
  ) {
    throw preorderError("Mauvais produit ou mauvaise variante : attribution refusée", "VARIANT_MISMATCH", 409);
  }
  const give = Math.min(deal.quantity - deal.allocatedQty, maxUnits);
  if (give <= 0) return 0;

  const lastReceipt = await tx.shipDealReceipt.findFirst({
    where: { supplyId: supply.id, status: "VERIFIED" },
    orderBy: { verifiedAt: "desc" },
    select: { id: true },
  });
  await tx.shipDealAllocation.create({
    data: {
      shipDealId: deal.id,
      supplyId: supply.id,
      receiptId: lastReceipt?.id ?? null,
      quantity: give,
      allocatedByUserId: ctx.actorUserId ?? null,
    },
  });
  // contrainte SQL : allocated + released ≤ accepted (aucune double attribution)
  await tx.shipDealSupply.update({
    where: { id: supply.id },
    data: { allocatedQty: { increment: give } },
  });
  const allocated = deal.allocatedQty + give;
  let current = await tx.shipDeal.update({
    where: { id: deal.id },
    data: { allocatedQty: allocated, supplyId: supply.id },
  });
  const next = stageForAllocation({
    allocatedQty: allocated,
    quantity: deal.quantity,
    hasSupply: true,
  });
  const meta = { units: give, allocated, quantity: deal.quantity, supplyId: supply.id };
  if (next !== deal.stage) {
    current = await moveStage(tx, current, next, "SYSTEM", {
      actorUserId: ctx.actorUserId,
      event: next === "RECEIVED" ? "RECEIVED" : "RECEIVED_PARTIAL",
      meta,
    });
  } else {
    await addEvent(tx, { shipDealId: deal.id, type: "ALLOCATED", actorUserId: ctx.actorUserId, meta });
  }

  if (next === "RECEIVED" && ctx.autoReady) {
    // Mode automatique : réception + contrôle + attribution complets → prêt
    const readyAt = new Date();
    await moveStage(tx, current, "READY", "SYSTEM", {
      event: "READY",
      meta: { auto: true },
      data: { readyAt },
    });
    ctx.notices.push({ dealId: deal.id, kind: "ready", to: "buyer", keySuffix: String(readyAt.getTime()) });
  } else if (next === "RECEIVED") {
    ctx.notices.push({ dealId: deal.id, kind: "received", to: "buyer" });
  } else {
    ctx.notices.push({ dealId: deal.id, kind: "partial", to: "buyer", keySuffix: String(allocated) });
  }
  return give;
}

/**
 * Attribue les unités acceptées et libres d'un lot aux précommandes payées
 * du même produit + variante : d'abord celles rattachées au lot, puis par
 * ordre de paiement. `dealIds` = attribution manuelle ciblée.
 */
export async function allocateSupply(
  tx: Tx,
  input: {
    supplyId: string;
    actorUserId?: string | null;
    dealIds?: string[];
    maxUnits?: number;
  },
) {
  const supply = await lockSupply(tx, input.supplyId);
  const notices: Notices = [];
  if (supply.status === "CANCELLED") {
    throw preorderError("Lot annulé", "SUPPLY_CANCELLED", 409);
  }
  let available = supply.acceptedQty - supply.allocatedQty - supply.releasedToStockQty;
  let cap = input.maxUnits ?? Number.POSITIVE_INFINITY;
  if (available <= 0 && !input.dealIds) return { allocated: 0, notices };

  const shop = await tx.shop.findUniqueOrThrow({
    where: { id: supply.shopId },
    select: { shipDealAutoReady: true },
  });
  const candidates = await tx.shipDeal.findMany({
    where: {
      productId: supply.productId,
      mode: "PREORDER",
      status: "PAID",
      stage: { in: [...ALLOCATABLE_STAGES] },
      ...(input.dealIds ? { id: { in: input.dealIds } } : {}),
    },
    orderBy: [{ paidAt: "asc" }, { createdAt: "asc" }],
    select: {
      id: true,
      supplyId: true,
      optionColor: true,
      optionSize: true,
      quantity: true,
      allocatedQty: true,
    },
  });
  if (input.dealIds) {
    const found = new Map(candidates.map((d) => [d.id, d]));
    for (const id of input.dealIds) {
      const deal = found.get(id);
      if (!deal) {
        // Déjà servie entre-temps (double clic, attribution simultanée) :
        // rien à faire, ce n'est pas une erreur.
        const served = await tx.shipDeal.findFirst({
          where: { id, productId: supply.productId, mode: "PREORDER", status: "PAID" },
          select: { quantity: true, allocatedQty: true },
        });
        if (served && served.allocatedQty >= served.quantity) continue;
        throw preorderError("Précommande non attribuable (étape ou produit)", "NOT_ALLOCATABLE", 409);
      }
      if (variantKey(deal.optionColor, deal.optionSize) !== supply.variantKey) {
        throw preorderError("Mauvaise variante : attribution refusée", "VARIANT_MISMATCH", 409);
      }
    }
  }
  if (available <= 0) return { allocated: 0, notices };
  const eligible = candidates
    .filter(
      (d) =>
        variantKey(d.optionColor, d.optionSize) === supply.variantKey &&
        d.allocatedQty < d.quantity,
    )
    .sort((a, b) => Number(b.supplyId === supply.id) - Number(a.supplyId === supply.id));

  let total = 0;
  for (const deal of eligible) {
    if (available <= 0 || cap <= 0) break;
    const give = await allocateUnits(tx, supply, deal.id, Math.min(available, cap), {
      actorUserId: input.actorUserId,
      autoReady: shop.shipDealAutoReady,
      notices,
    });
    available -= give;
    cap -= give;
    total += give;
  }
  return { allocated: total, notices };
}

/** Correction : retire une attribution (avant que le colis soit déclaré prêt). */
export async function releaseAllocation(
  tx: Tx,
  input: { allocationId: string; shopId: string; actorUserId: string; reason: string },
) {
  const allocation = await tx.shipDealAllocation.findUnique({ where: { id: input.allocationId } });
  if (!allocation || allocation.status !== "ACTIVE") {
    throw preorderError("Attribution introuvable", "NOT_FOUND", 404);
  }
  const supply = await lockSupply(tx, allocation.supplyId);
  if (supply.shopId !== input.shopId) throw preorderError("Attribution introuvable", "NOT_FOUND", 404);
  const deal = await lockShipDeal(tx, allocation.shipDealId);
  if (deal.stage !== "PARTIALLY_RECEIVED" && deal.stage !== "RECEIVED") {
    throw preorderError(
      "Colis déjà déclaré prêt ou remis : retirez d'abord le statut « prêt »",
      "NOT_DEALLOCATABLE",
      409,
    );
  }
  await tx.shipDealAllocation.update({
    where: { id: allocation.id },
    data: {
      status: "RELEASED",
      releasedAt: new Date(),
      releasedByUserId: input.actorUserId,
      releaseReason: input.reason.slice(0, 300),
    },
  });
  await tx.shipDealSupply.update({
    where: { id: supply.id },
    data: { allocatedQty: { decrement: allocation.quantity } },
  });
  const allocated = deal.allocatedQty - allocation.quantity;
  const current = await tx.shipDeal.update({
    where: { id: deal.id },
    data: { allocatedQty: allocated },
  });
  const next = stageForAllocation({
    allocatedQty: allocated,
    quantity: deal.quantity,
    hasSupply: Boolean(deal.supplyId),
  });
  const meta = { allocationId: allocation.id, units: allocation.quantity, reason: input.reason };
  if (next !== deal.stage) {
    await moveStage(tx, current, next, "SYSTEM", {
      actorUserId: input.actorUserId,
      event: "DEALLOCATED",
      meta,
    });
  } else {
    await addEvent(tx, { shipDealId: deal.id, type: "DEALLOCATED", actorUserId: input.actorUserId, meta });
  }
  return { released: allocation.quantity };
}

/**
 * Surplus d'un lot versé au stock libre (Product.quantity). Refusé tant que
 * des précommandes de ce produit + variante attendent encore des unités.
 */
export async function releaseSurplusToStock(
  tx: Tx,
  input: { supplyId: string; shopId: string; actorUserId: string; quantity: number },
) {
  const supply = await lockSupply(tx, input.supplyId);
  if (supply.shopId !== input.shopId) throw preorderError("Lot introuvable", "NOT_FOUND", 404);
  const qty = Math.floor(input.quantity);
  const available = supply.acceptedQty - supply.allocatedQty - supply.releasedToStockQty;
  if (!Number.isFinite(qty) || qty < 1 || qty > available) {
    throw preorderError(`Au plus ${Math.max(0, available)} unité(s) libre(s) sur ce lot`, "BAD_QTY");
  }
  const waiting = await tx.shipDeal.findMany({
    where: {
      productId: supply.productId,
      mode: "PREORDER",
      status: "PAID",
      // une demande d'annulation peut être refusée : ses unités restent dues
      stage: { in: [...ALLOCATABLE_STAGES, "CANCEL_REQUESTED"] },
    },
    select: { optionColor: true, optionSize: true, quantity: true, allocatedQty: true },
  });
  const stillNeeded = waiting.some(
    (d) =>
      variantKey(d.optionColor, d.optionSize) === supply.variantKey &&
      d.allocatedQty < d.quantity,
  );
  if (stillNeeded) {
    throw preorderError(
      "Des précommandes attendent encore ce produit : attribuez-leur d'abord les unités",
      "PREORDERS_WAITING",
      409,
    );
  }
  await tx.shipDealSupply.update({
    where: { id: supply.id },
    data: { releasedToStockQty: { increment: qty } },
  });
  const product = await tx.product.findUniqueOrThrow({ where: { id: supply.productId } });
  // Article à variantes : les unités vont sur la variante du lot.
  const restocked = await restock(tx, {
    productId: product.id,
    optionColor: supply.optionColor,
    optionSize: supply.optionSize,
    quantity: qty,
  });
  if (!restocked) {
    throw preorderError(
      "Cette variante n'existe plus sur l'article : recrée-la avant de libérer le lot",
      "VARIANT_MISSING",
      409,
    );
  }
  if (product.status === "SOLD") {
    await tx.product.update({ where: { id: product.id }, data: { status: "ACTIVE" } });
  }
  const base = {
    shopId: supply.shopId,
    productId: supply.productId,
    optionColor: supply.optionColor,
    optionSize: supply.optionSize,
    variantKey: supply.variantKey,
    supplyId: supply.id,
    kind: "RELEASE_TO_FREE_STOCK" as const,
    actorUserId: input.actorUserId,
    note: "Surplus du lot versé au stock libre",
  };
  await tx.stockMovement.create({ data: { ...base, pool: "RESERVED", quantity: -qty } });
  await tx.stockMovement.create({ data: { ...base, pool: "FREE", quantity: qty } });
  return { released: qty };
}

// ─── Colis prêt ──────────────────────────────────────────────────────

/**
 * « Marquer comme prêt et notifier » : une précommande à la fois même en
 * action groupée ; celles qui ne sont pas entièrement reçues et attribuées
 * sont ignorées (jamais de notification « prêt » avant).
 */
export async function markReady(
  tx: Tx,
  input: { dealIds: string[]; shopIds: string[]; actorUserId: string },
) {
  const notices: Notices = [];
  const ready: string[] = [];
  const skipped: { id: string; code: string }[] = [];
  for (const id of [...new Set(input.dealIds)]) {
    const deal = await tx.shipDeal.findUnique({ where: { id } });
    if (!deal || !input.shopIds.includes(deal.shopId)) {
      skipped.push({ id, code: "NOT_FOUND" });
      continue;
    }
    const locked = await lockShipDeal(tx, id);
    if (
      locked.mode !== "PREORDER" ||
      !locked.stage ||
      !canDeclareReady({
        stage: locked.stage as PreorderStage,
        allocatedQty: locked.allocatedQty,
        quantity: locked.quantity,
      })
    ) {
      skipped.push({ id, code: "NOT_READY" });
      continue;
    }
    const readyAt = new Date();
    await moveStage(tx, locked, "READY", "SELLER", {
      actorUserId: input.actorUserId,
      event: "READY",
      data: { readyAt },
    });
    ready.push(id);
    notices.push({ dealId: id, kind: "ready", to: "buyer", keySuffix: String(readyAt.getTime()) });
  }
  return { ready, skipped, notices };
}

/** Colis à revoir (défaut constaté après « prêt ») : retour au contrôle. */
export async function unmarkReady(
  tx: Tx,
  input: { dealId: string; actorUserId: string; reason: string },
) {
  const deal = await lockShipDeal(tx, input.dealId);
  const active = await tx.shipDealFulfillment.count({
    where: { shipDealId: deal.id, status: { in: [...ACTIVE_FULFILLMENT] } },
  });
  if (active > 0) {
    throw preorderError("Une demande de retrait ou de livraison est en cours", "FULFILLMENT_ACTIVE", 409);
  }
  return moveStage(tx, deal, "RECEIVED", "SELLER", {
    actorUserId: input.actorUserId,
    event: "MESSAGE",
    meta: { unready: true, reason: input.reason },
    data: { readyAt: null },
  });
}

// ─── Récupération : retrait ou livraison ─────────────────────────────

async function assertNoActiveFulfillment(tx: Tx, shipDealId: string) {
  const active = await tx.shipDealFulfillment.findFirst({
    where: { shipDealId, status: { in: [...ACTIVE_FULFILLMENT] } },
  });
  if (active) {
    throw preorderError("Une demande de récupération est déjà en cours", "FULFILLMENT_ACTIVE", 409);
  }
}

function assertBuyer(deal: ShipDeal, buyerId: string) {
  if (deal.buyerUserId !== buyerId) {
    throw preorderError("Cette précommande appartient à un autre acheteur", "FORBIDDEN_BUYER", 403);
  }
}

/**
 * Commande de remise (Order SHIPDEAL) : le produit est déjà payé, seule la
 * livraison éventuelle s'ajoute. Elle suit ensuite le circuit existant
 * (QR, livreur, confirmation). À la remise, releaseEscrowToSeller enregistre
 * la commission ; le vendeur vérifié a déjà reçu le prix net (avance).
 */
async function createHandoverOrder(
  tx: Tx,
  deal: ShipDeal,
  input: {
    type: FulfillmentType;
    contactPhone: string;
    shippingCents: number;
    fulfillment?: ShipDealFulfillment;
  },
) {
  const productCents = deal.negotiatedCents * deal.quantity;
  const handover = await createShopHandover(tx, deal.buyerUserId, deal.shopId);
  const f = input.fulfillment;
  let status: "PAID" | "ASSIGNED" | "READY_FOR_PICKUP" =
    input.type === "PICKUP" ? "READY_FOR_PICKUP" : "PAID";
  let courierId: string | null = null;
  let courierDistanceKm: number | null = null;
  let etaMinutes: number | null = null;
  let etaAt: Date | null = null;
  let courierNote: string | null = null;
  if (input.type === "DELIVERY" && f?.deliveryLat != null && f.deliveryLng != null) {
    const zone = f.zoneId
      ? await tx.deliveryZone.findUnique({ where: { id: f.zoneId }, select: { kind: true } })
      : null;
    const proposal = await findBestCourier({
      destLat: f.deliveryLat,
      destLng: f.deliveryLng,
      commune: f.deliveryCommune,
      remoteZone: zone?.kind === "REMOTE",
      shopId: deal.shopId,
      zoneId: f.zoneId,
    });
    if (proposal) {
      courierId = proposal.courier.id;
      courierDistanceKm = proposal.eta.distanceKm;
      etaMinutes = proposal.eta.etaMinutes;
      etaAt = proposal.eta.etaAt;
      status = "ASSIGNED";
      courierNote = courierAssignNote(proposal.courier.name);
    }
  }
  // Le type du Business, pour le nommer dans la note de retrait.
  const advanced =
    input.type === "PICKUP" && deal.sellerAdvancedAt
      ? await tx.shop.findUnique({
          where: { id: deal.shopId },
          select: { businessType: { select: { id: true, label: true } } },
        })
      : null;
  const order = await tx.order.create({
    data: {
      buyerId: deal.buyerUserId,
      shopId: deal.shopId,
      productId: deal.productId,
      purchaseType: "SHIPDEAL",
      quantity: deal.quantity,
      productCents,
      shippingCents: input.shippingCents,
      totalCents: productCents + input.shippingCents,
      amountCents: productCents + input.shippingCents,
      fulfillmentType: input.type,
      deliveryCity: f?.deliveryCity ?? null,
      deliveryAddress: f?.deliveryAddress ?? null,
      deliveryCommune: f?.deliveryCommune ?? null,
      deliveryQuartier: f?.deliveryQuartier ?? null,
      deliveryAvenue: f?.deliveryAvenue ?? null,
      deliveryParcelle: f?.deliveryParcelle ?? null,
      deliveryLat: f?.deliveryLat ?? null,
      deliveryLng: f?.deliveryLng ?? null,
      contactPhone: input.contactPhone.trim(),
      optionColor: deal.optionColor,
      optionSize: deal.optionSize,
      handoverId: handover.id,
      zoneId: f?.zoneId ?? null,
      distanceKm: f?.distanceKm ?? null,
      courierId,
      courierDistanceKm,
      etaMinutes,
      etaAt,
      status,
      paidAt: deal.paidAt ?? new Date(),
      compareAtCents: deal.publicPriceCents * deal.quantity,
      promoId: null,
      promoPercent: 0,
      promoTier: null,
    },
  });
  await tx.deliveryEvent.create({
    data: {
      orderId: order.id,
      status,
      note:
        input.type === "PICKUP"
          ? deal.sellerAdvancedAt
            ? `Précommande ShopDeal prête — retrait au Business. Prix déjà versé à ${trustWords(advanced?.businessType).thisVerified}.`
            : "Précommande ShopDeal prête — retrait au Business. Le vendeur est payé à la remise."
          : courierNote
            ? `Précommande ShopDeal · livraison payée · ${courierNote}`
            : "Précommande ShopDeal · livraison payée — en attente d'un livreur",
      actorUserId: deal.buyerUserId,
    },
  });
  const itemCode = `${handover.code}-${order.id.slice(-4).toUpperCase()}`;
  await tx.pickupReceipt.create({
    data: {
      orderId: order.id,
      code: itemCode,
      qrPayload: buildHandoverQrPayload({ orderId: order.id, code: itemCode, shopId: deal.shopId }),
    },
  });
  return { order, courierAssigned: Boolean(courierId) };
}

export async function choosePickup(
  tx: Tx,
  input: { dealId: string; buyerId: string; contactPhone: string },
) {
  const deal = await lockShipDeal(tx, input.dealId);
  assertBuyer(deal, input.buyerId);
  if (deal.stage === "FULFILLMENT_SELECTED" && deal.orderId) {
    // double envoi : même commande de retrait, rien de recréé
    const done = await tx.shipDealFulfillment.findFirst({
      where: { shipDealId: deal.id, type: "PICKUP", status: "CONFIRMED" },
    });
    if (done) return { orderId: deal.orderId, replayed: true, notices: [] as Notices };
  }
  if (currentStage(deal) !== "READY") {
    throw preorderError("Le colis n'est pas encore prêt", "NOT_READY", 409);
  }
  await assertNoActiveFulfillment(tx, deal.id);
  const { order } = await createHandoverOrder(tx, deal, {
    type: "PICKUP",
    contactPhone: input.contactPhone,
    shippingCents: 0,
  });
  await tx.shipDealFulfillment.create({
    data: {
      shipDealId: deal.id,
      type: "PICKUP",
      status: "CONFIRMED",
      contactPhone: input.contactPhone.trim(),
      currency: deal.currency,
      confirmedAt: new Date(),
      orderId: order.id,
      requestedByUserId: input.buyerId,
    },
  });
  await moveStage(tx, deal, "FULFILLMENT_SELECTED", "BUYER", {
    actorUserId: input.buyerId,
    event: "PICKUP_SELECTED",
    meta: { orderId: order.id },
    data: { order: { connect: { id: order.id } } },
  });
  await addEvent(tx, {
    shipDealId: deal.id,
    type: "FULFILLMENT_ORDER_CREATED",
    actorUserId: input.buyerId,
    meta: { orderId: order.id, type: "PICKUP" },
  });
  const notices: Notices = [{ dealId: deal.id, kind: "pickup", to: "seller" }];
  return { orderId: order.id, replayed: false, notices };
}

export type DeliveryAddress = {
  city: string;
  commune?: string | null;
  quartier?: string | null;
  avenue?: string | null;
  parcelle?: string | null;
  lat?: number | null;
  lng?: number | null;
};

/**
 * Demande de livraison sur un colis PRÊT. Les frais sont calculés tout de
 * suite si la zone est connue (sinon le vendeur les fixe), puis présentés à
 * l'acheteur : rien n'est facturé avant son acceptation.
 */
export async function requestDelivery(
  tx: Tx,
  input: {
    dealId: string;
    buyerId: string;
    address: DeliveryAddress;
    contactPhone: string;
  },
) {
  const deal = await lockShipDeal(tx, input.dealId);
  assertBuyer(deal, input.buyerId);
  if (currentStage(deal) !== "READY") {
    throw preorderError("Le colis n'est pas encore prêt", "NOT_READY", 409);
  }
  await assertNoActiveFulfillment(tx, deal.id);
  const city = input.address.city.trim();
  if (!city) throw preorderError("Ville de livraison obligatoire", "BAD_ADDRESS");
  const fulfillment = await tx.shipDealFulfillment.create({
    data: {
      shipDealId: deal.id,
      type: "DELIVERY",
      status: "REQUESTED",
      deliveryCity: city,
      deliveryCommune: input.address.commune?.trim() || null,
      deliveryQuartier: input.address.quartier?.trim() || null,
      deliveryAvenue: input.address.avenue?.trim() || null,
      deliveryParcelle: input.address.parcelle?.trim() || null,
      deliveryAddress: composeAddress({
        city,
        commune: input.address.commune,
        quartier: input.address.quartier,
        avenue: input.address.avenue,
        parcelle: input.address.parcelle,
      }),
      deliveryLat: input.address.lat ?? null,
      deliveryLng: input.address.lng ?? null,
      contactPhone: input.contactPhone.trim(),
      currency: deal.currency,
      requestedByUserId: input.buyerId,
    },
  });
  let current = await moveStage(tx, deal, "DELIVERY_REQUESTED", "BUYER", {
    actorUserId: input.buyerId,
    event: "DELIVERY_REQUESTED",
    meta: { fulfillmentId: fulfillment.id },
  });
  const notices: Notices = [
    { dealId: deal.id, kind: "deliveryRequest", to: "seller", keySuffix: fulfillment.id },
  ];
  try {
    const quote = await quoteShipping({
      shopId: deal.shopId,
      city,
      commune: input.address.commune,
      lat: input.address.lat,
      lng: input.address.lng,
    });
    const shop = await tx.shop.findUnique({
      where: { id: deal.shopId },
      select: { fxCdfPerUsd: true, fxKwPerUsd: true },
    });
    const feeCents = deliveryCents(quote.shippingCents, deal.currency, shop);
    await tx.shipDealFulfillment.update({
      where: { id: fulfillment.id },
      data: {
        status: "QUOTED",
        feeCents,
        distanceKm: quote.distanceKm,
        zoneId: quote.zoneId,
        deliveryLat: quote.destLat,
        deliveryLng: quote.destLng,
        deliveryCommune: fulfillment.deliveryCommune ?? quote.commune,
        quotedAt: new Date(),
      },
    });
    current = await moveStage(tx, current, "DELIVERY_FEE_PENDING", "SYSTEM", {
      event: "DELIVERY_QUOTED",
      meta: { fulfillmentId: fulfillment.id, feeCents, auto: true },
    });
    notices.push({
      dealId: deal.id,
      kind: "fee",
      to: "buyer",
      keySuffix: fulfillment.id,
      vars: { money: formatFee(feeCents, deal.currency) },
    });
  } catch (error) {
    // Zone inconnue / hors zone : le vendeur fixera les frais à la main.
    await addEvent(tx, {
      shipDealId: deal.id,
      type: "MESSAGE",
      meta: {
        fulfillmentId: fulfillment.id,
        autoQuoteFailed: error instanceof Error ? error.message.slice(0, 200) : "unknown",
      },
    });
  }
  return { fulfillmentId: fulfillment.id, stage: current.stage, notices };
}

function formatFee(cents: number, currency: string) {
  return formatMoney(cents, parseCurrency(currency));
}

/** Frais fixés (ou corrigés) par le vendeur. */
export async function quoteDelivery(
  tx: Tx,
  input: { dealId: string; actorUserId: string; feeCents: number },
) {
  const fee = Math.floor(input.feeCents);
  if (!Number.isFinite(fee) || fee < 0) throw preorderError("Frais invalides", "BAD_FEE");
  let deal = await lockShipDeal(tx, input.dealId);
  const stage = currentStage(deal);
  if (stage !== "DELIVERY_REQUESTED" && stage !== "DELIVERY_FEE_PENDING") {
    throw preorderError("Aucune demande de livraison à chiffrer", "NO_DELIVERY_REQUEST", 409);
  }
  const fulfillment = await tx.shipDealFulfillment.findFirst({
    where: { shipDealId: deal.id, type: "DELIVERY", status: { in: ["REQUESTED", "QUOTED"] } },
    orderBy: { createdAt: "desc" },
  });
  if (!fulfillment) throw preorderError("Demande de livraison introuvable", "NOT_FOUND", 404);
  if (stage === "DELIVERY_FEE_PENDING") {
    // nouveau devis : l'ancien n'est plus acceptable
    deal = await moveStage(tx, deal, "DELIVERY_REQUESTED", "SELLER", {
      actorUserId: input.actorUserId,
      event: "MESSAGE",
      meta: { requote: true, fulfillmentId: fulfillment.id, previousFee: fulfillment.feeCents },
    });
  }
  await tx.shipDealFulfillment.update({
    where: { id: fulfillment.id },
    data: { status: "QUOTED", feeCents: fee, quotedAt: new Date(), quotedByUserId: input.actorUserId },
  });
  await moveStage(tx, deal, "DELIVERY_FEE_PENDING", "SELLER", {
    actorUserId: input.actorUserId,
    event: "DELIVERY_QUOTED",
    meta: { fulfillmentId: fulfillment.id, feeCents: fee },
  });
  const notices: Notices = [
    {
      dealId: deal.id,
      kind: "fee",
      to: "buyer",
      keySuffix: `${fulfillment.id}:${fee}`,
      vars: { money: formatFee(fee, deal.currency) },
    },
  ];
  return { fulfillmentId: fulfillment.id, feeCents: fee, notices };
}

/**
 * L'acheteur accepte ET paie les frais affichés (`expectedFeeCents`) : débit
 * séparé du produit, commande de remise créée, livreur proposé.
 */
export async function acceptDeliveryFee(
  tx: Tx,
  input: {
    dealId: string;
    buyerId: string;
    fulfillmentId: string;
    expectedFeeCents: number;
  },
) {
  const deal = await lockShipDeal(tx, input.dealId);
  assertBuyer(deal, input.buyerId);
  const fulfillment = await tx.shipDealFulfillment.findUnique({ where: { id: input.fulfillmentId } });
  if (
    fulfillment?.shipDealId === deal.id &&
    fulfillment.status === "CONFIRMED" &&
    fulfillment.orderId
  ) {
    // double envoi : frais déjà payés une fois, rien n'est redébité
    return {
      orderId: fulfillment.orderId,
      courierAssigned: false,
      balanceCents: null,
      replayed: true,
      notices: [] as Notices,
    };
  }
  if (currentStage(deal) !== "DELIVERY_FEE_PENDING") {
    throw preorderError("Aucuns frais de livraison à accepter", "NO_FEE_PENDING", 409);
  }
  if (!fulfillment || fulfillment.shipDealId !== deal.id || fulfillment.status !== "QUOTED") {
    throw preorderError("Devis de livraison introuvable", "NOT_FOUND", 404);
  }
  const fee = fulfillment.feeCents ?? 0;
  if (fee !== input.expectedFeeCents) {
    throw preorderError("Les frais de livraison ont changé", "FEE_CHANGED", 409);
  }
  const shop = await tx.shop.findUniqueOrThrow({ where: { id: deal.shopId } });
  const paymentRef = `SHIPDEAL:${deal.id}:DELIVERY:${fulfillment.id}`;
  let balanceCents: number | null = null;
  if (fee > 0) {
    const debit = await debitBuyerWallet(tx, {
      buyerId: input.buyerId,
      currency: parseCurrency(deal.currency),
      shopFx: shopFxRates(shop),
      totalCents: fee,
      fxRef: `FX-${deal.productId.slice(0, 8)}`,
      paymentRef,
      metadata: {
        shipDealId: deal.id,
        fulfillmentId: fulfillment.id,
        productId: deal.productId,
        shopId: deal.shopId,
        productCents: 0,
        shippingCents: fee,
        currency: parseCurrency(deal.currency),
        deliveryFee: true,
        escrow: true,
      },
    });
    balanceCents = debit.newBalance;
  }
  const payment = await tx.shipDealPayment.create({
    data: {
      shipDealId: deal.id,
      kind: "DELIVERY",
      amountCents: fee,
      currency: deal.currency,
      status: "SUCCESS",
      paymentRef,
      idempotencyKey: `shipdeal:${fulfillment.id}:delivery`,
    },
  });
  const { order, courierAssigned } = await createHandoverOrder(tx, deal, {
    type: "DELIVERY",
    contactPhone: fulfillment.contactPhone ?? "",
    shippingCents: fee,
    fulfillment,
  });
  await tx.shipDealPayment.update({ where: { id: payment.id }, data: { orderId: order.id } });
  await tx.shipDealFulfillment.update({
    where: { id: fulfillment.id },
    data: { status: "CONFIRMED", confirmedAt: new Date(), paymentId: payment.id, orderId: order.id },
  });
  await moveStage(tx, deal, "FULFILLMENT_SELECTED", "BUYER", {
    actorUserId: input.buyerId,
    event: "DELIVERY_PAID",
    meta: { fulfillmentId: fulfillment.id, feeCents: fee, paymentId: payment.id },
    data: { order: { connect: { id: order.id } } },
  });
  await addEvent(tx, {
    shipDealId: deal.id,
    type: "FULFILLMENT_ORDER_CREATED",
    actorUserId: input.buyerId,
    meta: { orderId: order.id, type: "DELIVERY" },
  });
  const notices: Notices = [
    {
      dealId: deal.id,
      kind: "deliveryPaid",
      to: "seller",
      vars: { money: formatFee(fee, deal.currency) },
    },
  ];
  return { orderId: order.id, courierAssigned, balanceCents, replayed: false, notices };
}

/** Refus des frais, ou retrait de la demande : retour au choix (colis prêt). */
export async function withdrawDelivery(
  tx: Tx,
  input: { dealId: string; buyerId: string },
) {
  const deal = await lockShipDeal(tx, input.dealId);
  assertBuyer(deal, input.buyerId);
  const stage = currentStage(deal);
  if (stage !== "DELIVERY_REQUESTED" && stage !== "DELIVERY_FEE_PENDING") {
    throw preorderError("Aucune demande de livraison en cours", "NO_DELIVERY_REQUEST", 409);
  }
  const fulfillment = await tx.shipDealFulfillment.findFirst({
    where: { shipDealId: deal.id, type: "DELIVERY", status: { in: ["REQUESTED", "QUOTED"] } },
    orderBy: { createdAt: "desc" },
  });
  if (fulfillment) {
    await tx.shipDealFulfillment.update({
      where: { id: fulfillment.id },
      data:
        fulfillment.status === "QUOTED"
          ? { status: "REFUSED", refusedAt: new Date() }
          : { status: "CANCELLED", cancelledAt: new Date() },
    });
  }
  await moveStage(tx, deal, "READY", "BUYER", {
    actorUserId: input.buyerId,
    event: stage === "DELIVERY_FEE_PENDING" ? "DELIVERY_FEE_REFUSED" : "MESSAGE",
    meta: { fulfillmentId: fulfillment?.id ?? null, withdrawn: true },
  });
  return { notices: [] as Notices };
}

// ─── Annulation et remboursement ─────────────────────────────────────

type RefundDue = { missingCents: number; deadline: Date };

/** Crédite l'acheteur de tout ce qu'il a payé, puis étape REFUNDED. */
async function creditBuyerRefund(
  tx: Tx,
  deal: ShipDeal,
  input: { actorUserId: string | null; reason: string },
) {
  const payments = await tx.shipDealPayment.findMany({
    where: { shipDealId: deal.id, status: "SUCCESS" },
  });
  const currency = parseCurrency(deal.currency);
  const refundCents = payments.reduce((sum, p) => sum + p.amountCents, 0);
  if (refundCents > 0) {
    const wallet = await tx.wallet.findUnique({ where: { userId: deal.buyerUserId } });
    if (!wallet) throw preorderError("Portefeuille introuvable", "NO_WALLET", 500);
    await lockWallet(tx, wallet.id);
    const locked = await tx.wallet.findUniqueOrThrow({ where: { id: wallet.id } });
    await tx.wallet.update({
      where: { id: locked.id },
      data: applyBucketDelta(locked, currency, refundCents, "BUYER"),
    });
    await tx.walletTransaction.create({
      data: {
        walletId: locked.id,
        type: "REFUND",
        amountCents: refundCents,
        currency,
        balanceAfterCents: walletCents(locked, currency) + refundCents,
        provider: "INTERNAL",
        status: "SUCCESS",
        reference: `REF-SD-${deal.id.slice(0, 8)}`,
        metadata: {
          shipDealId: deal.id,
          productId: deal.productId,
          reason: input.reason.slice(0, 300),
          payments: payments.map((p) => p.id),
        },
      },
    });
  }
  const now = new Date();
  await tx.shipDealPayment.updateMany({
    where: { shipDealId: deal.id, status: "SUCCESS" },
    data: { status: "REFUNDED", refundedAt: now },
  });
  await moveStage(tx, deal, "REFUNDED", "SYSTEM", {
    actorUserId: input.actorUserId,
    event: "REFUNDED",
    meta: { refundCents, currency },
    data: { refundedAt: now, refundedCents: refundCents },
  });
  return refundCents;
}

/**
 * Précommande annulée (étape CANCELLED / UNAVAILABLE déjà posée) : unités et
 * remise demandée libérées, avance reprise au vendeur, acheteur remboursé.
 *
 * Portefeuille vendeur insuffisant : l'annulation reste enregistrée, mais le
 * remboursement attend que le vendeur rende l'avance (délai, puis
 * suspension : `refund-due.ts`). L'acheteur n'est jamais remboursé à moitié.
 */
async function refundPreorder(
  tx: Tx,
  deal: ShipDeal,
  input: { actorUserId: string; reason: string },
): Promise<{ refundCents: number; due: RefundDue | null }> {
  const now = new Date();
  await releaseAllAllocations(tx, {
    shipDealId: deal.id,
    actorUserId: input.actorUserId,
    reason: input.reason,
  });
  await tx.shipDealFulfillment.updateMany({
    where: { shipDealId: deal.id, status: { in: ["REQUESTED", "QUOTED"] } },
    data: { status: "CANCELLED", cancelledAt: now },
  });
  const reclaim = await reclaimSellerAdvance(tx, {
    dealId: deal.id,
    actorUserId: input.actorUserId,
    reason: input.reason,
    by: "seller",
    onInsufficient: "report",
  });
  if (reclaim.missingCents > 0) {
    const deadline = refundDueDeadlineFrom(now);
    await tx.shipDeal.update({
      where: { id: deal.id },
      data: { refundDueAt: now, refundDueDeadline: deadline },
    });
    await addEvent(tx, {
      shipDealId: deal.id,
      type: "MESSAGE",
      actorUserId: input.actorUserId,
      meta: {
        refundDue: {
          missingCents: reclaim.missingCents,
          deadline: deadline.toISOString(),
          reason: input.reason.slice(0, 300),
        },
      },
    });
    return { refundCents: 0, due: { missingCents: reclaim.missingCents, deadline } };
  }
  const fresh = await tx.shipDeal.findUniqueOrThrow({ where: { id: deal.id } });
  const refundCents = await creditBuyerRefund(tx, fresh, input);
  return { refundCents, due: null };
}

/** Avis d'un remboursement mis en attente (acheteur + vendeur). */
function refundDueNotices(dealId: string, due: RefundDue): Notices {
  const deadline = formatEta(due.deadline);
  return [
    { dealId, kind: "refundPending", to: "buyer", vars: { deadline } },
    { dealId, kind: "refundDue", to: "seller", vars: { deadline } },
  ];
}

/**
 * Relance d'un remboursement en attente (tâche périodique, `refund-due-job`).
 * Portefeuille du vendeur suffisant : avance reprise, acheteur remboursé,
 * boutiques réactivées si plus rien n'est en retard. Sinon, délai dépassé :
 * boutiques du vendeur suspendues (une seule fois par précommande).
 */
export async function settleDueRefund(
  tx: Tx,
  input: { dealId: string; now?: Date },
): Promise<{
  status: "noop" | "refunded" | "suspended" | "waiting";
  refundCents: number;
  notices: Notices;
}> {
  const now = input.now ?? new Date();
  const deal = await lockShipDeal(tx, input.dealId);
  if (
    deal.mode !== "PREORDER" ||
    !deal.refundDueAt ||
    (deal.stage !== "CANCELLED" && deal.stage !== "UNAVAILABLE")
  ) {
    return { status: "noop", refundCents: 0, notices: [] };
  }
  const shop = await tx.shop.findUnique({
    where: { id: deal.shopId },
    select: { ownerUserId: true },
  });
  const owner = shop?.ownerUserId ?? null;
  const reason = deal.cancelReason || "Précommande annulée";
  const reclaim = await reclaimSellerAdvance(tx, {
    dealId: deal.id,
    actorUserId: null,
    reason,
    by: "seller",
    onInsufficient: "report",
  });
  if (reclaim.missingCents === 0) {
    const fresh = await tx.shipDeal.findUniqueOrThrow({ where: { id: deal.id } });
    const refundCents = await creditBuyerRefund(tx, fresh, { actorUserId: null, reason });
    const reactivated = owner ? await reactivateSellerShopsIfClear(tx, owner, now) : 0;
    const notices: Notices = [
      { dealId: deal.id, kind: deal.stage === "UNAVAILABLE" ? "unavailable" : "refunded", to: "buyer" },
    ];
    if (reactivated > 0) notices.push({ dealId: deal.id, kind: "shopReactivated", to: "seller" });
    return { status: "refunded", refundCents, notices };
  }
  if (
    owner &&
    deal.refundDueDeadline &&
    deal.refundDueDeadline.getTime() <= now.getTime() &&
    !deal.refundDueSuspendedAt
  ) {
    const shops = await suspendSellerShops(tx, owner, now);
    await tx.shipDeal.update({
      where: { id: deal.id },
      data: { refundDueSuspendedAt: now },
    });
    await addEvent(tx, {
      shipDealId: deal.id,
      type: "MESSAGE",
      meta: { sellerSuspended: { shops, reason: "PREORDER_REFUND_OVERDUE" } },
    });
    return {
      status: "suspended",
      refundCents: 0,
      notices: [
        { dealId: deal.id, kind: "sellerSuspended", to: "seller" },
        { dealId: deal.id, kind: "refundOverdue", to: "buyer" },
      ],
    };
  }
  return { status: "waiting", refundCents: 0, notices: [] };
}

/** Demande d'annulation par l'acheteur (décision du vendeur ensuite). */
export async function requestCancel(
  tx: Tx,
  input: { dealId: string; buyerId: string; reason: string },
) {
  const deal = await lockShipDeal(tx, input.dealId);
  assertBuyer(deal, input.buyerId);
  const stage = currentStage(deal);
  if (stage === "CANCEL_REQUESTED") {
    throw preorderError("Annulation déjà demandée", "ALREADY_REQUESTED", 409);
  }
  if (!isCancellableStage(stage)) {
    throw preorderError("Cette précommande ne peut plus être annulée", "NOT_CANCELLABLE", 409);
  }
  await moveStage(tx, deal, "CANCEL_REQUESTED", "BUYER", {
    actorUserId: input.buyerId,
    event: "CANCEL_REQUESTED",
    meta: { previous: stage, reason: input.reason },
    data: { cancelRequestedAt: new Date(), cancelReason: input.reason.slice(0, 500) },
  });
  return { notices: [{ dealId: deal.id, kind: "cancelRequest", to: "seller" }] as Notices };
}

/** Décision du vendeur sur une demande d'annulation. */
export async function resolveCancelRequest(
  tx: Tx,
  input: { dealId: string; actorUserId: string; accept: boolean; note?: string | null },
) {
  const deal = await lockShipDeal(tx, input.dealId);
  if (currentStage(deal) !== "CANCEL_REQUESTED") {
    throw preorderError("Aucune demande d'annulation en attente", "NO_CANCEL_REQUEST", 409);
  }
  if (input.accept) {
    const reason = deal.cancelReason || "Annulation demandée par l'acheteur";
    const cancelled = await moveStage(tx, deal, "CANCELLED", "SELLER", {
      actorUserId: input.actorUserId,
      event: "CANCELLED",
      meta: { byBuyerRequest: true, reason },
      data: { cancelledAt: new Date() },
    });
    const outcome = await refundPreorder(tx, cancelled, { actorUserId: input.actorUserId, reason });
    return {
      refundCents: outcome.refundCents,
      refundDue: outcome.due,
      notices: outcome.due
        ? refundDueNotices(deal.id, outcome.due)
        : ([{ dealId: deal.id, kind: "refunded", to: "buyer" }] as Notices),
    };
  }
  const request = await tx.shipDealEvent.findFirst({
    where: { shipDealId: deal.id, type: "CANCEL_REQUESTED" },
    orderBy: { createdAt: "desc" },
  });
  const previous = (request?.meta as { previous?: string } | null)?.previous;
  const back: PreorderStage =
    previous && previous !== "CANCEL_REQUESTED" ? (previous as PreorderStage) : "SUPPLY_PENDING";
  await moveStage(tx, deal, back, "SELLER", {
    actorUserId: input.actorUserId,
    event: "MESSAGE",
    meta: { cancelRefused: true, note: input.note ?? null },
    data: { cancelRequestedAt: null },
  });
  return {
    refundCents: 0,
    refundDue: null,
    notices: [
      {
        dealId: deal.id,
        kind: "cancelRefused",
        to: "buyer",
        keySuffix: String(Date.now()),
        vars: { note: input.note ?? "" },
      },
    ] as Notices,
  };
}

/**
 * Le vendeur annule (ou déclare le produit indisponible) : l'avance est
 * reprise sur son portefeuille, puis l'acheteur est remboursé en entier,
 * de façon traçable, sur son solde. Portefeuille insuffisant : annulation
 * enregistrée, remboursement en attente (`refundDue`).
 */
export async function cancelPreorderBySeller(
  tx: Tx,
  input: { dealId: string; actorUserId: string; reason: string; unavailable: boolean },
) {
  const deal = await lockShipDeal(tx, input.dealId);
  const stage = currentStage(deal);
  if (!isCancellableStage(stage)) {
    throw preorderError("Cette précommande ne peut plus être annulée ici", "NOT_CANCELLABLE", 409);
  }
  const reason = input.reason.trim() || (input.unavailable ? "Produit indisponible" : "Annulée par le Business");
  const to: PreorderStage = input.unavailable ? "UNAVAILABLE" : "CANCELLED";
  const moved = await moveStage(tx, deal, to, "SELLER", {
    actorUserId: input.actorUserId,
    event: input.unavailable ? "UNAVAILABLE" : "CANCELLED",
    meta: { reason },
    data: { cancelledAt: new Date(), cancelReason: reason.slice(0, 500) },
  });
  const outcome = await refundPreorder(tx, moved, { actorUserId: input.actorUserId, reason });
  return {
    refundCents: outcome.refundCents,
    refundDue: outcome.due,
    notices: outcome.due
      ? refundDueNotices(deal.id, outcome.due)
      : ([
          { dealId: deal.id, kind: input.unavailable ? "unavailable" : "refunded", to: "buyer" },
        ] as Notices),
  };
}
