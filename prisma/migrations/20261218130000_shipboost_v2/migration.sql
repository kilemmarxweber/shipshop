-- ShipBoost v2 : ciblage (pays, province, rayon), objectif, pacing, statut,
-- historique d'exposition par visiteur, impressions visibles, interactions,
-- conversions attribuées, agrégats journaliers, rapports, réglages versionnés.
-- Additive uniquement : aucune table de commande ou de paiement n'est modifiée.

-- AlterTable
ALTER TABLE "shop_boost" ADD COLUMN     "addToCarts" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "alertsSent" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "cancelledOrders" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "comments" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "confirmedOrders" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "endedAt" TIMESTAMP(3),
ADD COLUMN     "firstImpressionAt" TIMESTAMP(3),
ADD COLUMN     "geoStrict" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "goalImpressions" INTEGER,
ADD COLUMN     "likes" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "objective" TEXT NOT NULL DEFAULT 'VISIBILITY',
ADD COLUMN     "orders" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "priority" DOUBLE PRECISION NOT NULL DEFAULT 1,
ADD COLUMN     "productViews" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "reach" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "revenueCents" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "served" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "shares" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "shopVisits" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "status" TEXT NOT NULL DEFAULT 'ACTIVE',
ADD COLUMN     "statusAt" TIMESTAMP(3),
ADD COLUMN     "statusReason" TEXT,
ADD COLUMN     "targetCountry" TEXT,
ADD COLUMN     "targetLat" DOUBLE PRECISION,
ADD COLUMN     "targetLng" DOUBLE PRECISION,
ADD COLUMN     "targetProvince" TEXT,
ADD COLUMN     "targetRadiusKm" DOUBLE PRECISION,
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "visibleSec" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "boost_user_exposure" (
    "id" TEXT NOT NULL,
    "boostId" TEXT NOT NULL,
    "viewer" TEXT NOT NULL,
    "served" INTEGER NOT NULL DEFAULT 0,
    "impressions" INTEGER NOT NULL DEFAULT 0,
    "clicks" INTEGER NOT NULL DEFAULT 0,
    "lastPosition" INTEGER,
    "nextGap" INTEGER NOT NULL DEFAULT 0,
    "dayKey" TEXT,
    "dayServed" INTEGER NOT NULL DEFAULT 0,
    "dayImpressions" INTEGER NOT NULL DEFAULT 0,
    "dayClicks" INTEGER NOT NULL DEFAULT 0,
    "zoneCity" TEXT,
    "zoneCommune" TEXT,
    "zoneQuartier" TEXT,
    "firstSeenAt" TIMESTAMP(3),
    "lastSeenAt" TIMESTAMP(3),
    "lastServedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "boost_user_exposure_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "boost_viewer" (
    "viewer" TEXT NOT NULL,
    "position" INTEGER NOT NULL DEFAULT 0,
    "hourKey" TEXT,
    "hourEvents" INTEGER NOT NULL DEFAULT 0,
    "flaggedAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "boost_viewer_pkey" PRIMARY KEY ("viewer")
);

-- CreateTable
CREATE TABLE "boost_impression" (
    "id" TEXT NOT NULL,
    "boostId" TEXT NOT NULL,
    "viewer" TEXT NOT NULL,
    "serveId" TEXT NOT NULL,
    "position" INTEGER,
    "scrollsSince" INTEGER,
    "repeat" INTEGER NOT NULL DEFAULT 1,
    "visibleMs" INTEGER NOT NULL,
    "ratioPct" INTEGER NOT NULL,
    "platform" TEXT NOT NULL,
    "zoneCity" TEXT,
    "zoneCommune" TEXT,
    "zoneQuartier" TEXT,
    "servedAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "boost_impression_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "boost_interaction" (
    "id" TEXT NOT NULL,
    "boostId" TEXT NOT NULL,
    "viewer" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "dedupeKey" TEXT NOT NULL,
    "serveId" TEXT,
    "source" TEXT NOT NULL DEFAULT 'SERVER',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "boost_interaction_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "boost_conversion" (
    "id" TEXT NOT NULL,
    "boostId" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "viewer" TEXT NOT NULL,
    "attribution" TEXT NOT NULL,
    "touchAt" TIMESTAMP(3) NOT NULL,
    "orderedAt" TIMESTAMP(3) NOT NULL,
    "amountCents" INTEGER NOT NULL,
    "currency" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "confirmedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "boost_conversion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "boost_daily_stat" (
    "id" TEXT NOT NULL,
    "boostId" TEXT NOT NULL,
    "day" TEXT NOT NULL,
    "served" INTEGER NOT NULL DEFAULT 0,
    "impressions" INTEGER NOT NULL DEFAULT 0,
    "reach" INTEGER NOT NULL DEFAULT 0,
    "clicks" INTEGER NOT NULL DEFAULT 0,
    "engagements" INTEGER NOT NULL DEFAULT 0,
    "conversions" INTEGER NOT NULL DEFAULT 0,
    "revenueCents" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "boost_daily_stat_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "boost_report" (
    "id" TEXT NOT NULL,
    "boostId" TEXT NOT NULL,
    "data" JSONB NOT NULL,
    "generatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "boost_report_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "boost_configuration" (
    "id" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "values" JSONB NOT NULL,
    "changedById" TEXT,
    "reason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "boost_configuration_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "boost_job_state" (
    "key" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "boost_job_state_pkey" PRIMARY KEY ("key")
);

-- CreateIndex
CREATE INDEX "boost_user_exposure_viewer_lastServedAt_idx" ON "boost_user_exposure"("viewer", "lastServedAt");

-- CreateIndex
CREATE UNIQUE INDEX "boost_user_exposure_boostId_viewer_key" ON "boost_user_exposure"("boostId", "viewer");

-- CreateIndex
CREATE UNIQUE INDEX "boost_impression_serveId_key" ON "boost_impression"("serveId");

-- CreateIndex
CREATE INDEX "boost_impression_boostId_createdAt_idx" ON "boost_impression"("boostId", "createdAt");

-- CreateIndex
CREATE INDEX "boost_impression_viewer_boostId_createdAt_idx" ON "boost_impression"("viewer", "boostId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "boost_interaction_dedupeKey_key" ON "boost_interaction"("dedupeKey");

-- CreateIndex
CREATE INDEX "boost_interaction_boostId_kind_createdAt_idx" ON "boost_interaction"("boostId", "kind", "createdAt");

-- CreateIndex
CREATE INDEX "boost_interaction_viewer_boostId_createdAt_idx" ON "boost_interaction"("viewer", "boostId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "boost_conversion_orderId_key" ON "boost_conversion"("orderId");

-- CreateIndex
CREATE INDEX "boost_conversion_boostId_status_idx" ON "boost_conversion"("boostId", "status");

-- CreateIndex
CREATE INDEX "boost_conversion_status_orderedAt_idx" ON "boost_conversion"("status", "orderedAt");

-- CreateIndex
CREATE UNIQUE INDEX "boost_daily_stat_boostId_day_key" ON "boost_daily_stat"("boostId", "day");

-- CreateIndex
CREATE UNIQUE INDEX "boost_report_boostId_key" ON "boost_report"("boostId");

-- CreateIndex
CREATE UNIQUE INDEX "boost_configuration_version_key" ON "boost_configuration"("version");

-- CreateIndex
CREATE INDEX "shop_boost_status_endsAt_idx" ON "shop_boost"("status", "endsAt");

-- AddForeignKey
ALTER TABLE "boost_user_exposure" ADD CONSTRAINT "boost_user_exposure_boostId_fkey" FOREIGN KEY ("boostId") REFERENCES "shop_boost"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "boost_impression" ADD CONSTRAINT "boost_impression_boostId_fkey" FOREIGN KEY ("boostId") REFERENCES "shop_boost"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "boost_interaction" ADD CONSTRAINT "boost_interaction_boostId_fkey" FOREIGN KEY ("boostId") REFERENCES "shop_boost"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "boost_conversion" ADD CONSTRAINT "boost_conversion_boostId_fkey" FOREIGN KEY ("boostId") REFERENCES "shop_boost"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "boost_daily_stat" ADD CONSTRAINT "boost_daily_stat_boostId_fkey" FOREIGN KEY ("boostId") REFERENCES "shop_boost"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "boost_report" ADD CONSTRAINT "boost_report_boostId_fkey" FOREIGN KEY ("boostId") REFERENCES "shop_boost"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Les compteurs existants restent ; à partir de cette version, « impressions »
-- ne compte plus que les affichages visibles. Les placements passés deviennent
-- des opportunités (borne basse).
UPDATE "shop_boost" SET "served" = "impressions" WHERE "served" = 0;
-- Campagnes déjà finies : terminées, sans alertes rétroactives au vendeur.
UPDATE "shop_boost" SET "status" = 'COMPLETED', "endedAt" = "endsAt", "statusAt" = NOW(), "alertsSent" = 4095 WHERE "endsAt" <= NOW();
