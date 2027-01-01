/**
 * ShipDeal 2.0 — tableau de bord vendeur des précommandes (lecture seule).
 */
import type { Prisma, ShipDealStage } from "@/generated/prisma/client";
import { prisma, withDbRetry } from "@/lib/prisma";
import { preorderBlock, preorderFeatureEnabled } from "./flags";
import { OPEN_SUPPLY_STATUSES } from "./service";
import { variantKey } from "./variant";
import { mediaCoverUrl } from "@/lib/media";

/** Étapes où la précommande attend encore des unités. */
const WAITING_STAGES: ShipDealStage[] = ["SUPPLY_PENDING", "SUPPLYING", "PARTIALLY_RECEIVED"];

/** Étapes « en cours » (hors terminées / remboursées). */
const OPEN_STAGES: ShipDealStage[] = [
  "SUPPLY_PENDING",
  "SUPPLYING",
  "PARTIALLY_RECEIVED",
  "RECEIVED",
  "READY",
  "DELIVERY_REQUESTED",
  "DELIVERY_FEE_PENDING",
  "FULFILLMENT_SELECTED",
  "UNAVAILABLE",
  "CANCEL_REQUESTED",
  "CANCELLED",
];

const dealRowSelect = {
  id: true,
  token: true,
  status: true,
  stage: true,
  stageAt: true,
  shopId: true,
  productId: true,
  quantity: true,
  allocatedQty: true,
  negotiatedCents: true,
  totalCents: true,
  currency: true,
  optionColor: true,
  optionSize: true,
  paidAt: true,
  estimatedReadyAt: true,
  delayedAt: true,
  delayReason: true,
  readyAt: true,
  cancelRequestedAt: true,
  cancelReason: true,
  supplyId: true,
  orderId: true,
  createdAt: true,
  sellerAdvanceCents: true,
  sellerAdvanceFeeCents: true,
  sellerAdvancedAt: true,
  sellerAdvanceReclaimedAt: true,
  refundDueAt: true,
  refundDueDeadline: true,
  refundDueSuspendedAt: true,
  product: { select: { id: true, title: true, images: true } },
  buyer: { select: { id: true, name: true, image: true } },
  fulfillments: {
    where: { status: { in: ["REQUESTED", "QUOTED", "CONFIRMED"] } },
    orderBy: { createdAt: "desc" },
    take: 1,
    select: {
      id: true,
      type: true,
      status: true,
      feeCents: true,
      deliveryAddress: true,
      contactPhone: true,
      orderId: true,
    },
  },
} satisfies Prisma.ShipDealSelect;

type DealRow = Prisma.ShipDealGetPayload<{ select: typeof dealRowSelect }>;

function iso(date: Date | null | undefined) {
  return date ? date.toISOString() : null;
}

export function serializePreorderRow(deal: DealRow, now = new Date()) {
  const waiting = deal.stage ? WAITING_STAGES.includes(deal.stage) : false;
  return {
    id: deal.id,
    token: deal.token,
    status: deal.status,
    stage: deal.stage,
    stageAt: iso(deal.stageAt),
    shopId: deal.shopId,
    productId: deal.productId,
    quantity: deal.quantity,
    allocatedQty: deal.allocatedQty,
    missingQty: Math.max(0, deal.quantity - deal.allocatedQty),
    negotiatedCents: deal.negotiatedCents,
    totalCents: deal.totalCents,
    currency: deal.currency,
    optionColor: deal.optionColor,
    optionSize: deal.optionSize,
    paidAt: iso(deal.paidAt),
    estimatedReadyAt: iso(deal.estimatedReadyAt),
    late: Boolean(
      waiting && deal.estimatedReadyAt && deal.estimatedReadyAt.getTime() < now.getTime(),
    ),
    delayedAt: iso(deal.delayedAt),
    delayReason: deal.delayReason,
    readyAt: iso(deal.readyAt),
    cancelRequestedAt: iso(deal.cancelRequestedAt),
    cancelReason: deal.cancelReason,
    supplyId: deal.supplyId,
    orderId: deal.orderId,
    createdAt: deal.createdAt.toISOString(),
    /** Prix net déjà versé au vendeur vérifié (null : ancien circuit, payé à la remise) */
    sellerAdvanceCents: deal.sellerAdvancedAt ? (deal.sellerAdvanceCents ?? 0) : null,
    sellerAdvanceFeeCents: deal.sellerAdvancedAt ? (deal.sellerAdvanceFeeCents ?? 0) : null,
    sellerAdvancedAt: iso(deal.sellerAdvancedAt),
    sellerAdvanceReclaimedAt: iso(deal.sellerAdvanceReclaimedAt),
    /** Annulée, remboursement en attente : l'avance doit revenir avant refundDueDeadline */
    refundDueAt: iso(deal.refundDueAt),
    refundDueDeadline: iso(deal.refundDueDeadline),
    refundDueSuspendedAt: iso(deal.refundDueSuspendedAt),
    product: deal.product,
    buyer: deal.buyer,
    fulfillment: deal.fulfillments[0] ?? null,
  };
}

const supplySelect = {
  id: true,
  shopId: true,
  productId: true,
  optionColor: true,
  optionSize: true,
  variantKey: true,
  supplierName: true,
  supplierRef: true,
  note: true,
  expectedQty: true,
  receivedQty: true,
  acceptedQty: true,
  damagedQty: true,
  allocatedQty: true,
  releasedToStockQty: true,
  status: true,
  estimatedAt: true,
  etaHistory: true,
  startedAt: true,
  closedAt: true,
  createdAt: true,
  product: { select: { id: true, title: true, images: true } },
  receipts: {
    orderBy: { receivedAt: "desc" },
    take: 20,
    select: {
      id: true,
      receivedQty: true,
      acceptedQty: true,
      damagedQty: true,
      missingQty: true,
      status: true,
      note: true,
      photos: true,
      receivedAt: true,
      verifiedAt: true,
    },
  },
  allocations: {
    where: { status: "ACTIVE" },
    select: { id: true, shipDealId: true, quantity: true, receiptId: true, createdAt: true },
  },
  _count: { select: { deals: true } },
} satisfies Prisma.ShipDealSupplySelect;

type SupplyRow = Prisma.ShipDealSupplyGetPayload<{ select: typeof supplySelect }>;

export function serializeSupply(row: SupplyRow) {
  return {
    id: row.id,
    shopId: row.shopId,
    productId: row.productId,
    optionColor: row.optionColor,
    optionSize: row.optionSize,
    supplierName: row.supplierName,
    supplierRef: row.supplierRef,
    note: row.note,
    expectedQty: row.expectedQty,
    receivedQty: row.receivedQty,
    acceptedQty: row.acceptedQty,
    damagedQty: row.damagedQty,
    allocatedQty: row.allocatedQty,
    releasedToStockQty: row.releasedToStockQty,
    /** Unités contrôlées encore libres (ni attribuées, ni versées au stock) */
    unallocatedQty: Math.max(0, row.acceptedQty - row.allocatedQty - row.releasedToStockQty),
    status: row.status,
    estimatedAt: iso(row.estimatedAt),
    etaHistory: row.etaHistory,
    startedAt: iso(row.startedAt),
    closedAt: iso(row.closedAt),
    createdAt: row.createdAt.toISOString(),
    product: row.product,
    linkedDeals: row._count.deals,
    receipts: row.receipts.map((r) => ({
      ...r,
      receivedAt: r.receivedAt.toISOString(),
      verifiedAt: iso(r.verifiedAt),
    })),
    allocations: row.allocations.map((a) => ({ ...a, createdAt: a.createdAt.toISOString() })),
  };
}

export async function loadSupplies(shopIds: string[], opts: { includeClosed?: boolean } = {}) {
  const since = new Date(Date.now() - 30 * 24 * 3600 * 1000);
  const rows = await withDbRetry(() =>
    prisma.shipDealSupply.findMany({
      where: {
        shopId: { in: shopIds },
        ...(opts.includeClosed
          ? { OR: [{ status: { in: OPEN_SUPPLY_STATUSES } }, { updatedAt: { gte: since } }] }
          : { status: { in: OPEN_SUPPLY_STATUSES } }),
      },
      orderBy: [{ status: "asc" }, { createdAt: "desc" }],
      take: 100,
      select: supplySelect,
    }),
  );
  return rows.map(serializeSupply);
}

export async function loadSupplyById(id: string) {
  const row = await withDbRetry(() =>
    prisma.shipDealSupply.findUnique({ where: { id }, select: supplySelect }),
  );
  return row ? serializeSupply(row) : null;
}

export async function loadSellerDashboard(shopIds: string[], stage?: ShipDealStage | null) {
  const now = new Date();
  // Après paiement, le statut reste PAID : c'est `stage` qui fait foi.
  const base = { shopId: { in: shopIds }, mode: "PREORDER" as const, status: "PAID" as const };

  const [byStage, deals, waiting, supplies, shops, refundsDue] = await Promise.all([
    withDbRetry(() =>
      prisma.shipDeal.groupBy({
        by: ["stage"],
        where: base,
        _count: { _all: true },
      }),
    ),
    withDbRetry(() =>
      prisma.shipDeal.findMany({
        where: { ...base, stage: stage ? stage : { in: OPEN_STAGES } },
        orderBy: [{ paidAt: "asc" }],
        take: 200,
        select: dealRowSelect,
      }),
    ),
    withDbRetry(() =>
      prisma.shipDeal.findMany({
        where: { ...base, stage: { in: WAITING_STAGES } },
        select: {
          shopId: true,
          productId: true,
          optionColor: true,
          optionSize: true,
          quantity: true,
          allocatedQty: true,
          paidAt: true,
          estimatedReadyAt: true,
          product: { select: { title: true, images: true } },
        },
      }),
    ),
    loadSupplies(shopIds, { includeClosed: true }),
    withDbRetry(() =>
      prisma.shop.findMany({
        where: { id: { in: shopIds } },
        select: {
          id: true,
          name: true,
          currency: true,
          shipDealPreorderEnabled: true,
          shipDealAutoReady: true,
          isActive: true,
          suspendedAt: true,
          suspendedReason: true,
          businessType: { select: { id: true, label: true } },
          owner: { select: { sellerKyc: { select: { status: true } } } },
        },
      }),
    ),
    // Annulées dont le remboursement attend que le vendeur rende l'avance
    withDbRetry(() =>
      prisma.shipDeal.findMany({
        where: {
          shopId: { in: shopIds },
          mode: "PREORDER",
          refundDueAt: { not: null },
          stage: { in: ["CANCELLED", "UNAVAILABLE"] },
        },
        orderBy: [{ refundDueDeadline: "asc" }],
        take: 100,
        select: dealRowSelect,
      }),
    ),
  ]);

  // Besoins par produit + variante, face aux approvisionnements ouverts.
  type Need = {
    shopId: string;
    productId: string;
    optionColor: string | null;
    optionSize: string | null;
    title: string;
    image: string | null;
    deals: number;
    neededQty: number;
    incomingQty: number;
    unallocatedQty: number;
    oldestPaidAt: string | null;
    late: number;
  };
  const needs = new Map<string, Need>();
  for (const row of waiting) {
    const key = `${row.productId}#${variantKey(row.optionColor, row.optionSize)}`;
    const need =
      needs.get(key) ??
      ({
        shopId: row.shopId,
        productId: row.productId,
        optionColor: row.optionColor,
        optionSize: row.optionSize,
        title: row.product.title,
        image: mediaCoverUrl(row.product.images),
        deals: 0,
        neededQty: 0,
        incomingQty: 0,
        unallocatedQty: 0,
        oldestPaidAt: null,
        late: 0,
      } satisfies Need);
    need.deals += 1;
    need.neededQty += Math.max(0, row.quantity - row.allocatedQty);
    const paid = row.paidAt?.toISOString() ?? null;
    if (paid && (!need.oldestPaidAt || paid < need.oldestPaidAt)) need.oldestPaidAt = paid;
    if (row.estimatedReadyAt && row.estimatedReadyAt < now) need.late += 1;
    needs.set(key, need);
  }
  for (const supply of supplies) {
    if (supply.status === "CANCELLED") continue;
    const need = needs.get(
      `${supply.productId}#${variantKey(supply.optionColor, supply.optionSize)}`,
    );
    if (!need) continue;
    // unités encore attendues (lots ouverts) + unités reçues non attribuées
    if (OPEN_SUPPLY_STATUSES.includes(supply.status)) {
      need.incomingQty += Math.max(0, supply.expectedQty - supply.receivedQty);
    }
    need.unallocatedQty += supply.unallocatedQty;
  }

  const rows = deals.map((deal) => serializePreorderRow(deal, now));
  const counts: Record<string, number> = {};
  for (const entry of byStage) {
    if (entry.stage) counts[entry.stage] = entry._count._all;
  }

  return {
    featureEnabled: preorderFeatureEnabled(),
    // Précommande réservée aux boutiques vérifiées (KYC vendeur approuvé).
    shops: shops.map(({ owner, ...shop }) => {
      const verified = owner?.sellerKyc?.status === "APPROVED";
      const block = preorderBlock(shop, verified);
      return { ...shop, verified, canPreorder: block === null, preorderBlock: block };
    }),
    counts,
    deals: rows,
    refundsDue: refundsDue.map((deal) => serializePreorderRow(deal, now)),
    needs: [...needs.values()]
      .map((need) => ({ ...need, uncoveredQty: Math.max(0, need.neededQty - need.incomingQty - need.unallocatedQty) }))
      .sort((a, b) => b.uncoveredQty - a.uncoveredQty || b.neededQty - a.neededQty),
    supplies,
    attention: {
      late: rows.filter((r) => r.late).length,
      receiptsToCheck: supplies.reduce(
        (sum, s) => sum + s.receipts.filter((r) => r.status === "PENDING_CHECK").length,
        0,
      ),
      readyToDeclare: rows.filter(
        (r) => r.stage === "RECEIVED" && r.allocatedQty >= r.quantity,
      ).length,
      deliveryToQuote: rows.filter((r) => r.stage === "DELIVERY_REQUESTED").length,
      cancelRequests: rows.filter((r) => r.stage === "CANCEL_REQUESTED").length,
      refundsDue: refundsDue.length,
    },
  };
}
