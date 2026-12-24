-- Course non retirée après le délai : rappel au livreur, puis propositions.
ALTER TABLE "mission_assignment" ADD COLUMN "cessionRemindedAt" TIMESTAMP(3);

CREATE TABLE "mission_offer" (
    "id" TEXT NOT NULL,
    "missionId" TEXT NOT NULL,
    "fromCourierId" TEXT NOT NULL,
    "toCourierId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decidedAt" TIMESTAMP(3),

    CONSTRAINT "mission_offer_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "mission_offer_missionId_idx" ON "mission_offer"("missionId");
CREATE INDEX "mission_offer_toCourierId_status_idx" ON "mission_offer"("toCourierId", "status");
CREATE INDEX "mission_offer_status_expiresAt_idx" ON "mission_offer"("status", "expiresAt");
-- Une seule proposition en attente par mission : deux livreurs ne la prennent pas.
CREATE UNIQUE INDEX "mission_offer_one_pending" ON "mission_offer"("missionId") WHERE "status" = 'PENDING';

ALTER TABLE "mission_offer" ADD CONSTRAINT "mission_offer_missionId_fkey" FOREIGN KEY ("missionId") REFERENCES "delivery_mission"("id") ON DELETE CASCADE ON UPDATE CASCADE;
