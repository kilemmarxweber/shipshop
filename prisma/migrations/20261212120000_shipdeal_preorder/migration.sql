-- ShipDeal 2.0 — précommande (achat anticipé).
-- Migration ADDITIVE uniquement : nouveaux enums, colonnes avec valeur par
-- défaut, nouvelles tables. Aucune colonne existante n'est modifiée ni
-- supprimée : l'ancien code continue de fonctionner sur ce schéma.
-- Retour arrière : voir docs/shipdeal-2.0-architecture.md (§ Migration).

-- CreateEnum
CREATE TYPE "PurchaseType" AS ENUM ('REAL_STOCK', 'SHIPDEAL');

-- CreateEnum
CREATE TYPE "ShipDealMode" AS ENUM ('IN_STOCK', 'PREORDER');

-- CreateEnum
CREATE TYPE "ShipDealStage" AS ENUM ('SUPPLY_PENDING', 'SUPPLYING', 'PARTIALLY_RECEIVED', 'RECEIVED', 'READY', 'DELIVERY_REQUESTED', 'DELIVERY_FEE_PENDING', 'FULFILLMENT_SELECTED', 'COMPLETED', 'UNAVAILABLE', 'CANCEL_REQUESTED', 'CANCELLED', 'REFUNDED');

-- CreateEnum
CREATE TYPE "ShipDealSupplyStatus" AS ENUM ('PLANNED', 'ORDERED', 'IN_TRANSIT', 'PARTIALLY_RECEIVED', 'RECEIVED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "ShipDealReceiptStatus" AS ENUM ('PENDING_CHECK', 'VERIFIED');

-- CreateEnum
CREATE TYPE "ShipDealAllocationStatus" AS ENUM ('ACTIVE', 'RELEASED');

-- CreateEnum
CREATE TYPE "ShipDealFulfillmentStatus" AS ENUM ('REQUESTED', 'QUOTED', 'CONFIRMED', 'REFUSED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "StockPool" AS ENUM ('FREE', 'RESERVED', 'DAMAGED');

-- CreateEnum
CREATE TYPE "StockMovementKind" AS ENUM ('PREORDER_RECEIPT', 'PREORDER_DAMAGED', 'PREORDER_ALLOCATION', 'PREORDER_RELEASE', 'PREORDER_HANDOVER', 'RELEASE_TO_FREE_STOCK', 'ADJUSTMENT');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "ShipDealEventType" ADD VALUE 'SUPPLY_STARTED';
ALTER TYPE "ShipDealEventType" ADD VALUE 'SUPPLY_DELAYED';
ALTER TYPE "ShipDealEventType" ADD VALUE 'ETA_UPDATED';
ALTER TYPE "ShipDealEventType" ADD VALUE 'RECEIVED_PARTIAL';
ALTER TYPE "ShipDealEventType" ADD VALUE 'RECEIVED';
ALTER TYPE "ShipDealEventType" ADD VALUE 'ALLOCATED';
ALTER TYPE "ShipDealEventType" ADD VALUE 'DEALLOCATED';
ALTER TYPE "ShipDealEventType" ADD VALUE 'READY';
ALTER TYPE "ShipDealEventType" ADD VALUE 'READY_NOTIFIED';
ALTER TYPE "ShipDealEventType" ADD VALUE 'PICKUP_SELECTED';
ALTER TYPE "ShipDealEventType" ADD VALUE 'DELIVERY_REQUESTED';
ALTER TYPE "ShipDealEventType" ADD VALUE 'DELIVERY_QUOTED';
ALTER TYPE "ShipDealEventType" ADD VALUE 'DELIVERY_FEE_REFUSED';
ALTER TYPE "ShipDealEventType" ADD VALUE 'DELIVERY_PAID';
ALTER TYPE "ShipDealEventType" ADD VALUE 'FULFILLMENT_ORDER_CREATED';
ALTER TYPE "ShipDealEventType" ADD VALUE 'COMPLETED';
ALTER TYPE "ShipDealEventType" ADD VALUE 'UNAVAILABLE';
ALTER TYPE "ShipDealEventType" ADD VALUE 'CANCEL_REQUESTED';
ALTER TYPE "ShipDealEventType" ADD VALUE 'REFUNDED';

-- AlterTable
ALTER TABLE "order" ADD COLUMN     "purchaseType" "PurchaseType" NOT NULL DEFAULT 'REAL_STOCK',
ADD COLUMN     "quantity" INTEGER NOT NULL DEFAULT 1;

-- AlterTable
ALTER TABLE "ship_deal" ADD COLUMN     "allocatedQty" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "cancelReason" TEXT,
ADD COLUMN     "cancelRequestedAt" TIMESTAMP(3),
ADD COLUMN     "completedAt" TIMESTAMP(3),
ADD COLUMN     "delayReason" TEXT,
ADD COLUMN     "delayedAt" TIMESTAMP(3),
ADD COLUMN     "estimatedReadyAt" TIMESTAMP(3),
ADD COLUMN     "mode" "ShipDealMode" NOT NULL DEFAULT 'IN_STOCK',
ADD COLUMN     "optionColor" TEXT,
ADD COLUMN     "optionSize" TEXT,
ADD COLUMN     "readyAt" TIMESTAMP(3),
ADD COLUMN     "readyNotifiedAt" TIMESTAMP(3),
ADD COLUMN     "refundedAt" TIMESTAMP(3),
ADD COLUMN     "refundedCents" INTEGER,
ADD COLUMN     "stage" "ShipDealStage",
ADD COLUMN     "stageAt" TIMESTAMP(3),
ADD COLUMN     "supplyId" TEXT;

-- AlterTable
ALTER TABLE "ship_deal_payment" ADD COLUMN     "currency" TEXT NOT NULL DEFAULT 'USD',
ADD COLUMN     "failureReason" TEXT,
ADD COLUMN     "idempotencyKey" TEXT,
ADD COLUMN     "kind" TEXT NOT NULL DEFAULT 'PRODUCT',
ADD COLUMN     "refundedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "shop" ADD COLUMN     "shipDealAutoReady" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "shipDealPreorderEnabled" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "ship_deal_supply" (
    "id" TEXT NOT NULL,
    "shopId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "optionColor" TEXT,
    "optionSize" TEXT,
    "variantKey" TEXT NOT NULL DEFAULT '',
    "supplierName" TEXT,
    "supplierRef" TEXT,
    "note" TEXT,
    "expectedQty" INTEGER NOT NULL,
    "receivedQty" INTEGER NOT NULL DEFAULT 0,
    "acceptedQty" INTEGER NOT NULL DEFAULT 0,
    "damagedQty" INTEGER NOT NULL DEFAULT 0,
    "allocatedQty" INTEGER NOT NULL DEFAULT 0,
    "releasedToStockQty" INTEGER NOT NULL DEFAULT 0,
    "status" "ShipDealSupplyStatus" NOT NULL DEFAULT 'PLANNED',
    "estimatedAt" TIMESTAMP(3),
    "etaHistory" JSONB NOT NULL DEFAULT '[]',
    "createdByUserId" TEXT NOT NULL,
    "startedAt" TIMESTAMP(3),
    "closedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ship_deal_supply_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ship_deal_receipt" (
    "id" TEXT NOT NULL,
    "supplyId" TEXT NOT NULL,
    "receivedQty" INTEGER NOT NULL,
    "acceptedQty" INTEGER NOT NULL DEFAULT 0,
    "damagedQty" INTEGER NOT NULL DEFAULT 0,
    "missingQty" INTEGER NOT NULL DEFAULT 0,
    "status" "ShipDealReceiptStatus" NOT NULL DEFAULT 'PENDING_CHECK',
    "note" TEXT,
    "photos" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "receivedByUserId" TEXT NOT NULL,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "verifiedByUserId" TEXT,
    "verifiedAt" TIMESTAMP(3),
    "idempotencyKey" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ship_deal_receipt_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ship_deal_allocation" (
    "id" TEXT NOT NULL,
    "shipDealId" TEXT NOT NULL,
    "supplyId" TEXT NOT NULL,
    "receiptId" TEXT,
    "quantity" INTEGER NOT NULL,
    "status" "ShipDealAllocationStatus" NOT NULL DEFAULT 'ACTIVE',
    "allocatedByUserId" TEXT,
    "releasedAt" TIMESTAMP(3),
    "releasedByUserId" TEXT,
    "releaseReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ship_deal_allocation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ship_deal_fulfillment" (
    "id" TEXT NOT NULL,
    "shipDealId" TEXT NOT NULL,
    "type" "FulfillmentType" NOT NULL,
    "status" "ShipDealFulfillmentStatus" NOT NULL DEFAULT 'REQUESTED',
    "deliveryCity" TEXT,
    "deliveryAddress" TEXT,
    "deliveryCommune" TEXT,
    "deliveryQuartier" TEXT,
    "deliveryAvenue" TEXT,
    "deliveryParcelle" TEXT,
    "deliveryLat" DOUBLE PRECISION,
    "deliveryLng" DOUBLE PRECISION,
    "contactPhone" TEXT,
    "feeCents" INTEGER,
    "currency" TEXT NOT NULL DEFAULT 'USD',
    "distanceKm" DOUBLE PRECISION,
    "zoneId" TEXT,
    "quotedAt" TIMESTAMP(3),
    "quotedByUserId" TEXT,
    "confirmedAt" TIMESTAMP(3),
    "refusedAt" TIMESTAMP(3),
    "cancelledAt" TIMESTAMP(3),
    "paymentId" TEXT,
    "orderId" TEXT,
    "requestedByUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ship_deal_fulfillment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_movement" (
    "id" TEXT NOT NULL,
    "shopId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "optionColor" TEXT,
    "optionSize" TEXT,
    "variantKey" TEXT NOT NULL DEFAULT '',
    "kind" "StockMovementKind" NOT NULL,
    "pool" "StockPool" NOT NULL,
    "quantity" INTEGER NOT NULL,
    "supplyId" TEXT,
    "receiptId" TEXT,
    "allocationId" TEXT,
    "shipDealId" TEXT,
    "orderId" TEXT,
    "actorUserId" TEXT,
    "note" TEXT,
    "idempotencyKey" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stock_movement_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ship_deal_supply_shopId_status_createdAt_idx" ON "ship_deal_supply"("shopId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "ship_deal_supply_productId_variantKey_status_idx" ON "ship_deal_supply"("productId", "variantKey", "status");

-- CreateIndex
CREATE UNIQUE INDEX "ship_deal_receipt_idempotencyKey_key" ON "ship_deal_receipt"("idempotencyKey");

-- CreateIndex
CREATE INDEX "ship_deal_receipt_supplyId_status_idx" ON "ship_deal_receipt"("supplyId", "status");

-- CreateIndex
CREATE INDEX "ship_deal_allocation_shipDealId_status_idx" ON "ship_deal_allocation"("shipDealId", "status");

-- CreateIndex
CREATE INDEX "ship_deal_allocation_supplyId_status_idx" ON "ship_deal_allocation"("supplyId", "status");

-- CreateIndex
CREATE INDEX "ship_deal_fulfillment_shipDealId_status_idx" ON "ship_deal_fulfillment"("shipDealId", "status");

-- CreateIndex
CREATE INDEX "ship_deal_fulfillment_status_createdAt_idx" ON "ship_deal_fulfillment"("status", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "stock_movement_idempotencyKey_key" ON "stock_movement"("idempotencyKey");

-- CreateIndex
CREATE INDEX "stock_movement_productId_variantKey_createdAt_idx" ON "stock_movement"("productId", "variantKey", "createdAt");

-- CreateIndex
CREATE INDEX "stock_movement_shopId_createdAt_idx" ON "stock_movement"("shopId", "createdAt");

-- CreateIndex
CREATE INDEX "stock_movement_supplyId_idx" ON "stock_movement"("supplyId");

-- CreateIndex
CREATE INDEX "stock_movement_shipDealId_idx" ON "stock_movement"("shipDealId");

-- CreateIndex
CREATE INDEX "order_shopId_purchaseType_status_idx" ON "order"("shopId", "purchaseType", "status");

-- CreateIndex
CREATE INDEX "ship_deal_shopId_mode_stage_idx" ON "ship_deal"("shopId", "mode", "stage");

-- CreateIndex
CREATE INDEX "ship_deal_productId_mode_stage_idx" ON "ship_deal"("productId", "mode", "stage");

-- CreateIndex
CREATE INDEX "ship_deal_buyerUserId_mode_stage_idx" ON "ship_deal"("buyerUserId", "mode", "stage");

-- CreateIndex
CREATE INDEX "ship_deal_supplyId_idx" ON "ship_deal"("supplyId");

-- CreateIndex
CREATE UNIQUE INDEX "ship_deal_payment_idempotencyKey_key" ON "ship_deal_payment"("idempotencyKey");

-- CreateIndex
CREATE INDEX "ship_deal_payment_shipDealId_kind_status_idx" ON "ship_deal_payment"("shipDealId", "kind", "status");

-- AddForeignKey
ALTER TABLE "ship_deal" ADD CONSTRAINT "ship_deal_supplyId_fkey" FOREIGN KEY ("supplyId") REFERENCES "ship_deal_supply"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ship_deal_supply" ADD CONSTRAINT "ship_deal_supply_shopId_fkey" FOREIGN KEY ("shopId") REFERENCES "shop"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ship_deal_supply" ADD CONSTRAINT "ship_deal_supply_productId_fkey" FOREIGN KEY ("productId") REFERENCES "product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ship_deal_receipt" ADD CONSTRAINT "ship_deal_receipt_supplyId_fkey" FOREIGN KEY ("supplyId") REFERENCES "ship_deal_supply"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ship_deal_allocation" ADD CONSTRAINT "ship_deal_allocation_shipDealId_fkey" FOREIGN KEY ("shipDealId") REFERENCES "ship_deal"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ship_deal_allocation" ADD CONSTRAINT "ship_deal_allocation_supplyId_fkey" FOREIGN KEY ("supplyId") REFERENCES "ship_deal_supply"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ship_deal_allocation" ADD CONSTRAINT "ship_deal_allocation_receiptId_fkey" FOREIGN KEY ("receiptId") REFERENCES "ship_deal_receipt"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ship_deal_fulfillment" ADD CONSTRAINT "ship_deal_fulfillment_shipDealId_fkey" FOREIGN KEY ("shipDealId") REFERENCES "ship_deal"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_movement" ADD CONSTRAINT "stock_movement_shopId_fkey" FOREIGN KEY ("shopId") REFERENCES "shop"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_movement" ADD CONSTRAINT "stock_movement_productId_fkey" FOREIGN KEY ("productId") REFERENCES "product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_movement" ADD CONSTRAINT "stock_movement_supplyId_fkey" FOREIGN KEY ("supplyId") REFERENCES "ship_deal_supply"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_movement" ADD CONSTRAINT "stock_movement_receiptId_fkey" FOREIGN KEY ("receiptId") REFERENCES "ship_deal_receipt"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_movement" ADD CONSTRAINT "stock_movement_allocationId_fkey" FOREIGN KEY ("allocationId") REFERENCES "ship_deal_allocation"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_movement" ADD CONSTRAINT "stock_movement_shipDealId_fkey" FOREIGN KEY ("shipDealId") REFERENCES "ship_deal"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- ─── Reprise des données existantes ─────────────────────────────────

-- Order.quantity : jusqu'ici la quantité n'existait que sur l'offre ShipDeal
-- et dans les métadonnées du paiement. Sans elle, un remboursement ne
-- remettait qu'une unité en stock.
UPDATE "order" o
SET "quantity" = d."quantity"
FROM "ship_deal" d
WHERE d."orderId" = o."id" AND d."quantity" > 1;

UPDATE "order" o
SET "quantity" = CASE
    WHEN (wt."metadata"->>'quantity') ~ '^[0-9]{1,6}$'
    THEN (wt."metadata"->>'quantity')::int
    ELSE 1
  END
FROM "wallet_transaction" wt
WHERE wt."type" = 'PURCHASE'
  AND wt."metadata" IS NOT NULL
  AND wt."metadata"->>'orderId' = o."id"
  AND o."quantity" = 1
  AND CASE
    WHEN (wt."metadata"->>'quantity') ~ '^[0-9]{1,6}$'
    THEN (wt."metadata"->>'quantity')::int
    ELSE 1
  END > 1;

-- Monnaie des paiements ShipDeal existants = monnaie de l'offre.
UPDATE "ship_deal_payment" p
SET "currency" = d."currency"
FROM "ship_deal" d
WHERE d."id" = p."shipDealId";

-- ─── Garde-fous SQL (Prisma ne les gère pas et ne les supprime pas) ──

ALTER TABLE "order"
  ADD CONSTRAINT "order_quantity_positive" CHECK ("quantity" >= 1);

-- Une précommande ne reçoit jamais plus d'unités qu'elle n'en a payées.
ALTER TABLE "ship_deal"
  ADD CONSTRAINT "ship_deal_allocated_qty_range"
  CHECK ("allocatedQty" >= 0 AND "allocatedQty" <= "quantity");

ALTER TABLE "ship_deal_payment"
  ADD CONSTRAINT "ship_deal_payment_kind_check"
  CHECK ("kind" IN ('PRODUCT', 'DELIVERY'));

-- Lot : attribué + versé au stock libre ≤ accepté ≤ reçu.
-- Une unité ne peut donc jamais être attribuée deux fois.
ALTER TABLE "ship_deal_supply"
  ADD CONSTRAINT "ship_deal_supply_qty_check"
  CHECK (
    "expectedQty" > 0
    AND "receivedQty" >= 0
    AND "damagedQty" >= 0
    AND "acceptedQty" >= 0
    AND "allocatedQty" >= 0
    AND "releasedToStockQty" >= 0
    AND "acceptedQty" + "damagedQty" <= "receivedQty"
    AND "allocatedQty" + "releasedToStockQty" <= "acceptedQty"
  );

ALTER TABLE "ship_deal_receipt"
  ADD CONSTRAINT "ship_deal_receipt_qty_check"
  CHECK (
    "receivedQty" >= 0
    AND "acceptedQty" >= 0
    AND "damagedQty" >= 0
    AND "missingQty" >= 0
    AND "acceptedQty" + "damagedQty" <= "receivedQty"
  );

ALTER TABLE "ship_deal_allocation"
  ADD CONSTRAINT "ship_deal_allocation_qty_positive" CHECK ("quantity" > 0);

ALTER TABLE "ship_deal_fulfillment"
  ADD CONSTRAINT "ship_deal_fulfillment_fee_check"
  CHECK ("feeCents" IS NULL OR "feeCents" >= 0);

ALTER TABLE "stock_movement"
  ADD CONSTRAINT "stock_movement_qty_nonzero" CHECK ("quantity" <> 0);
