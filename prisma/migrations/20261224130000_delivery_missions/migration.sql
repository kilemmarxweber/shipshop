-- Missions de livraison, véhicules des livreurs et expéditions groupées.
-- Ajouts seulement : aucune donnée existante n'est modifiée.
CREATE TABLE "delivery_mission" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'DELIVERY',
    "checkoutId" TEXT,
    "buyerId" TEXT NOT NULL,
    "courierId" TEXT,
    "cityId" TEXT,
    "stops" JSONB NOT NULL,
    "feeCents" INTEGER NOT NULL DEFAULT 0,
    "currency" TEXT NOT NULL DEFAULT 'USD',
    "distanceKm" DOUBLE PRECISION,
    "etaMinutes" INTEGER,
    "acceptedAt" TIMESTAMP(3),
    "releasedAt" TIMESTAMP(3),
    "refundedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "delivery_mission_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "mission_assignment" (
    "id" TEXT NOT NULL,
    "missionId" TEXT NOT NULL,
    "courierId" TEXT NOT NULL,
    "courierName" TEXT NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endedAt" TIMESTAMP(3),
    "endReason" TEXT,
    "actorUserId" TEXT,
    CONSTRAINT "mission_assignment_pkey" PRIMARY KEY ("id")
);
ALTER TABLE "order" ADD COLUMN "missionId" TEXT, ADD COLUMN "collectMissionId" TEXT;
ALTER TABLE "courier" ADD COLUMN "vehicleType" TEXT, ADD COLUMN "maxWeightGrams" INTEGER;
ALTER TABLE "shipment" ADD COLUMN "leadId" TEXT;
ALTER TABLE "parcel_label" ADD COLUMN "collectedAt" TIMESTAMP(3), ADD COLUMN "depositedAt" TIMESTAMP(3);

CREATE INDEX "delivery_mission_courierId_idx" ON "delivery_mission"("courierId");
CREATE INDEX "delivery_mission_checkoutId_idx" ON "delivery_mission"("checkoutId");
CREATE INDEX "delivery_mission_createdAt_idx" ON "delivery_mission"("createdAt");
CREATE INDEX "mission_assignment_missionId_startedAt_idx" ON "mission_assignment"("missionId", "startedAt");
CREATE INDEX "order_missionId_idx" ON "order"("missionId");
CREATE INDEX "order_collectMissionId_idx" ON "order"("collectMissionId");
CREATE INDEX "shipment_leadId_idx" ON "shipment"("leadId");

ALTER TABLE "delivery_mission" ADD CONSTRAINT "delivery_mission_checkoutId_fkey" FOREIGN KEY ("checkoutId") REFERENCES "checkout"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "delivery_mission" ADD CONSTRAINT "delivery_mission_buyerId_fkey" FOREIGN KEY ("buyerId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "delivery_mission" ADD CONSTRAINT "delivery_mission_courierId_fkey" FOREIGN KEY ("courierId") REFERENCES "courier"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "mission_assignment" ADD CONSTRAINT "mission_assignment_missionId_fkey" FOREIGN KEY ("missionId") REFERENCES "delivery_mission"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "order" ADD CONSTRAINT "order_missionId_fkey" FOREIGN KEY ("missionId") REFERENCES "delivery_mission"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "order" ADD CONSTRAINT "order_collectMissionId_fkey" FOREIGN KEY ("collectMissionId") REFERENCES "delivery_mission"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "shipment" ADD CONSTRAINT "shipment_leadId_fkey" FOREIGN KEY ("leadId") REFERENCES "shipment"("id") ON DELETE SET NULL ON UPDATE CASCADE;
