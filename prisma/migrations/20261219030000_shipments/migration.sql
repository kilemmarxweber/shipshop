-- Expeditions entre villes : colis, devis de transport acceptes par le client, historique.
-- CreateEnum
CREATE TYPE "ShipmentStatus" AS ENUM ('TO_WEIGH', 'QUOTED', 'DECLINED', 'READY', 'IN_TRANSIT', 'ARRIVED', 'RECEIVED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "ShipmentQuoteStatus" AS ENUM ('PROPOSED', 'ACCEPTED', 'DECLINED', 'REPLACED', 'REFUND_DUE', 'REFUNDED');

-- CreateTable
CREATE TABLE "shipment" (
    "id" TEXT NOT NULL,
    "handoverId" TEXT NOT NULL,
    "shopId" TEXT NOT NULL,
    "buyerId" TEXT NOT NULL,
    "fromCityId" TEXT NOT NULL,
    "toCityId" TEXT NOT NULL,
    "kind" "TransportRouteKind" NOT NULL,
    "status" "ShipmentStatus" NOT NULL DEFAULT 'TO_WEIGH',
    "preferredMode" "TransportMode" NOT NULL,
    "carrierReference" TEXT,
    "handedAt" TIMESTAMP(3),
    "arrivedAt" TIMESTAMP(3),
    "receivedAt" TIMESTAMP(3),
    "cancelledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "shipment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "shipment_quote" (
    "id" TEXT NOT NULL,
    "shipmentId" TEXT NOT NULL,
    "status" "ShipmentQuoteStatus" NOT NULL DEFAULT 'PROPOSED',
    "mode" "TransportMode" NOT NULL,
    "rateId" TEXT,
    "providerName" TEXT,
    "parcels" JSONB NOT NULL,
    "weightGrams" INTEGER NOT NULL,
    "billableGrams" INTEGER NOT NULL,
    "pricePerKgCents" INTEGER,
    "amountCents" INTEGER NOT NULL,
    "dueCents" INTEGER NOT NULL,
    "currency" TEXT NOT NULL,
    "minDays" INTEGER,
    "maxDays" INTEGER,
    "note" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decidedAt" TIMESTAMP(3),
    "paidAt" TIMESTAMP(3),
    "sellerUserId" TEXT,
    "refundDueAt" TIMESTAMP(3),
    "refundDeadline" TIMESTAMP(3),
    "refundedAt" TIMESTAMP(3),
    "suspendedAt" TIMESTAMP(3),

    CONSTRAINT "shipment_quote_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "shipment_event" (
    "id" TEXT NOT NULL,
    "shipmentId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "note" TEXT,
    "reference" TEXT,
    "actorUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "shipment_event_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "shipment_handoverId_key" ON "shipment"("handoverId");

-- CreateIndex
CREATE INDEX "shipment_shopId_status_createdAt_idx" ON "shipment"("shopId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "shipment_buyerId_createdAt_idx" ON "shipment"("buyerId", "createdAt");

-- CreateIndex
CREATE INDEX "shipment_fromCityId_toCityId_idx" ON "shipment"("fromCityId", "toCityId");

-- CreateIndex
CREATE INDEX "shipment_toCityId_status_idx" ON "shipment"("toCityId", "status");

-- CreateIndex
CREATE INDEX "shipment_quote_shipmentId_createdAt_idx" ON "shipment_quote"("shipmentId", "createdAt");

-- CreateIndex
CREATE INDEX "shipment_quote_status_refundDueAt_idx" ON "shipment_quote"("status", "refundDueAt");

-- CreateIndex
CREATE INDEX "shipment_quote_sellerUserId_status_idx" ON "shipment_quote"("sellerUserId", "status");

-- CreateIndex
CREATE INDEX "shipment_event_shipmentId_createdAt_idx" ON "shipment_event"("shipmentId", "createdAt");

-- AddForeignKey
ALTER TABLE "shipment" ADD CONSTRAINT "shipment_handoverId_fkey" FOREIGN KEY ("handoverId") REFERENCES "shop_handover"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shipment" ADD CONSTRAINT "shipment_shopId_fkey" FOREIGN KEY ("shopId") REFERENCES "shop"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shipment" ADD CONSTRAINT "shipment_buyerId_fkey" FOREIGN KEY ("buyerId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shipment" ADD CONSTRAINT "shipment_fromCityId_fkey" FOREIGN KEY ("fromCityId") REFERENCES "geo_city"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shipment" ADD CONSTRAINT "shipment_toCityId_fkey" FOREIGN KEY ("toCityId") REFERENCES "geo_city"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shipment_quote" ADD CONSTRAINT "shipment_quote_shipmentId_fkey" FOREIGN KEY ("shipmentId") REFERENCES "shipment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shipment_event" ADD CONSTRAINT "shipment_event_shipmentId_fkey" FOREIGN KEY ("shipmentId") REFERENCES "shipment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shipment_event" ADD CONSTRAINT "shipment_event_actorUserId_fkey" FOREIGN KEY ("actorUserId") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;
