-- Remboursement après remise décidé par l'équipe ShipShop (signalement).
-- Additive uniquement : une nouvelle table, aucune donnée existante modifiée.

-- CreateTable
CREATE TABLE "order_refund" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "issueId" TEXT,
    "shopId" TEXT NOT NULL,
    "buyerId" TEXT NOT NULL,
    "sellerUserId" TEXT NOT NULL,
    "decidedById" TEXT NOT NULL,
    "note" TEXT,
    "currency" TEXT NOT NULL,
    "productRefundCents" INTEGER NOT NULL,
    "shippingRefundCents" INTEGER NOT NULL DEFAULT 0,
    "refundCents" INTEGER NOT NULL,
    "sellerDueCents" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING_FUNDS',
    "dueDeadline" TIMESTAMP(3),
    "suspendedAt" TIMESTAMP(3),
    "refundedAt" TIMESTAMP(3),
    "breakdown" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "order_refund_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "order_refund_orderId_key" ON "order_refund"("orderId");

-- CreateIndex
CREATE UNIQUE INDEX "order_refund_issueId_key" ON "order_refund"("issueId");

-- CreateIndex
CREATE INDEX "order_refund_status_dueDeadline_idx" ON "order_refund"("status", "dueDeadline");

-- CreateIndex
CREATE INDEX "order_refund_sellerUserId_status_idx" ON "order_refund"("sellerUserId", "status");

-- CreateIndex
CREATE INDEX "order_refund_shopId_status_idx" ON "order_refund"("shopId", "status");

-- AddForeignKey
ALTER TABLE "order_refund" ADD CONSTRAINT "order_refund_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "order"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_refund" ADD CONSTRAINT "order_refund_issueId_fkey" FOREIGN KEY ("issueId") REFERENCES "order_issue"("id") ON DELETE SET NULL ON UPDATE CASCADE;
