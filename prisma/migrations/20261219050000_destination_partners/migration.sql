-- Partenaires de destination : recoivent les colis venus d'une autre ville,
-- puis les remettent au client ou les font livrer a domicile.
ALTER TYPE "ShipmentStatus" ADD VALUE IF NOT EXISTS 'AT_PARTNER' BEFORE 'RECEIVED';
ALTER TYPE "ShipmentStatus" ADD VALUE IF NOT EXISTS 'TO_DELIVER' BEFORE 'RECEIVED';
ALTER TYPE "ShipmentStatus" ADD VALUE IF NOT EXISTS 'DELIVERING' BEFORE 'RECEIVED';

-- CreateTable
CREATE TABLE "destination_partner" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "cityId" TEXT NOT NULL,
    "address" TEXT NOT NULL,
    "phone" TEXT,
    "lat" DOUBLE PRECISION,
    "lng" DOUBLE PRECISION,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "destination_partner_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "destination_partner_companyId_cityId_key" ON "destination_partner"("companyId", "cityId");
CREATE INDEX "destination_partner_cityId_isActive_idx" ON "destination_partner"("cityId", "isActive");
ALTER TABLE "destination_partner" ADD CONSTRAINT "destination_partner_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "courier_company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "destination_partner" ADD CONSTRAINT "destination_partner_cityId_fkey" FOREIGN KEY ("cityId") REFERENCES "geo_city"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AlterTable
ALTER TABLE "shipment" ADD COLUMN "partnerId" TEXT, ADD COLUMN "partnerReceivedAt" TIMESTAMP(3);
CREATE INDEX "shipment_partnerId_status_idx" ON "shipment"("partnerId", "status");
ALTER TABLE "shipment" ADD CONSTRAINT "shipment_partnerId_fkey" FOREIGN KEY ("partnerId") REFERENCES "destination_partner"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "shipment_event" ADD COLUMN "actorRole" TEXT;
