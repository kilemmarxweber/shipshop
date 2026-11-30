-- CreateEnum
CREATE TYPE "ShipDealStatus" AS ENUM ('DRAFT', 'PENDING', 'COUNTERED', 'ACCEPTED', 'REJECTED', 'EXPIRED', 'PAID', 'CANCELLED');

-- CreateEnum
CREATE TYPE "ShipDealActor" AS ENUM ('BUYER', 'SELLER', 'SYSTEM');

-- CreateEnum
CREATE TYPE "ShipDealEventType" AS ENUM ('CREATED', 'SENT', 'COUNTERED', 'ACCEPTED', 'REJECTED', 'EXPIRED', 'CANCELLED', 'PAID', 'VIEWED', 'MESSAGE');

-- AlterTable
ALTER TABLE "message" ADD COLUMN "shipDealId" TEXT;

-- CreateTable
CREATE TABLE "ship_deal" (
    "id" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "shopId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "sellerUserId" TEXT NOT NULL,
    "buyerUserId" TEXT NOT NULL,
    "publicPriceCents" INTEGER NOT NULL,
    "negotiatedCents" INTEGER NOT NULL,
    "quantity" INTEGER NOT NULL DEFAULT 1,
    "discountCents" INTEGER NOT NULL,
    "discountPercent" DECIMAL(7,2) NOT NULL,
    "shippingCents" INTEGER NOT NULL DEFAULT 0,
    "totalCents" INTEGER NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'USD',
    "note" TEXT,
    "status" "ShipDealStatus" NOT NULL DEFAULT 'DRAFT',
    "expiresAt" TIMESTAMP(3),
    "acceptedAt" TIMESTAMP(3),
    "paidAt" TIMESTAMP(3),
    "cancelledAt" TIMESTAMP(3),
    "orderId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ship_deal_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ship_deal_negotiation" (
    "id" TEXT NOT NULL,
    "shipDealId" TEXT NOT NULL,
    "actorUserId" TEXT NOT NULL,
    "actorRole" "ShipDealActor" NOT NULL,
    "proposedCents" INTEGER NOT NULL,
    "quantity" INTEGER NOT NULL DEFAULT 1,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ship_deal_negotiation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ship_deal_payment" (
    "id" TEXT NOT NULL,
    "shipDealId" TEXT NOT NULL,
    "orderId" TEXT,
    "amountCents" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'INITIATED',
    "paymentRef" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ship_deal_payment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ship_deal_event" (
    "id" TEXT NOT NULL,
    "shipDealId" TEXT NOT NULL,
    "type" "ShipDealEventType" NOT NULL,
    "actorUserId" TEXT,
    "meta" JSONB NOT NULL DEFAULT '{}',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ship_deal_event_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ship_deal_token_key" ON "ship_deal"("token");

-- CreateIndex
CREATE UNIQUE INDEX "ship_deal_orderId_key" ON "ship_deal"("orderId");

-- CreateIndex
CREATE INDEX "ship_deal_buyerUserId_status_createdAt_idx" ON "ship_deal"("buyerUserId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "ship_deal_sellerUserId_status_createdAt_idx" ON "ship_deal"("sellerUserId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "ship_deal_shopId_status_createdAt_idx" ON "ship_deal"("shopId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "ship_deal_productId_status_idx" ON "ship_deal"("productId", "status");

-- CreateIndex
CREATE INDEX "ship_deal_conversationId_createdAt_idx" ON "ship_deal"("conversationId", "createdAt");

-- CreateIndex
CREATE INDEX "ship_deal_status_expiresAt_idx" ON "ship_deal"("status", "expiresAt");

-- CreateIndex
CREATE INDEX "ship_deal_negotiation_shipDealId_createdAt_idx" ON "ship_deal_negotiation"("shipDealId", "createdAt");

-- CreateIndex
CREATE INDEX "ship_deal_negotiation_actorUserId_createdAt_idx" ON "ship_deal_negotiation"("actorUserId", "createdAt");

-- CreateIndex
CREATE INDEX "ship_deal_payment_shipDealId_status_idx" ON "ship_deal_payment"("shipDealId", "status");

-- CreateIndex
CREATE INDEX "ship_deal_payment_paymentRef_idx" ON "ship_deal_payment"("paymentRef");

-- CreateIndex
CREATE INDEX "ship_deal_event_shipDealId_createdAt_idx" ON "ship_deal_event"("shipDealId", "createdAt");

-- CreateIndex
CREATE INDEX "ship_deal_event_type_createdAt_idx" ON "ship_deal_event"("type", "createdAt");

-- CreateIndex
CREATE INDEX "message_shipDealId_idx" ON "message"("shipDealId");

-- AddForeignKey
ALTER TABLE "message" ADD CONSTRAINT "message_shipDealId_fkey" FOREIGN KEY ("shipDealId") REFERENCES "ship_deal"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ship_deal" ADD CONSTRAINT "ship_deal_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "conversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ship_deal" ADD CONSTRAINT "ship_deal_shopId_fkey" FOREIGN KEY ("shopId") REFERENCES "shop"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ship_deal" ADD CONSTRAINT "ship_deal_productId_fkey" FOREIGN KEY ("productId") REFERENCES "product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ship_deal" ADD CONSTRAINT "ship_deal_sellerUserId_fkey" FOREIGN KEY ("sellerUserId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ship_deal" ADD CONSTRAINT "ship_deal_buyerUserId_fkey" FOREIGN KEY ("buyerUserId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ship_deal" ADD CONSTRAINT "ship_deal_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "order"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ship_deal_negotiation" ADD CONSTRAINT "ship_deal_negotiation_shipDealId_fkey" FOREIGN KEY ("shipDealId") REFERENCES "ship_deal"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ship_deal_negotiation" ADD CONSTRAINT "ship_deal_negotiation_actorUserId_fkey" FOREIGN KEY ("actorUserId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ship_deal_payment" ADD CONSTRAINT "ship_deal_payment_shipDealId_fkey" FOREIGN KEY ("shipDealId") REFERENCES "ship_deal"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ship_deal_event" ADD CONSTRAINT "ship_deal_event_shipDealId_fkey" FOREIGN KEY ("shipDealId") REFERENCES "ship_deal"("id") ON DELETE CASCADE ON UPDATE CASCADE;
