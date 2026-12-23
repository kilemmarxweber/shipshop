-- Versions des vidéos (qualités, HLS, miniatures). Ajout seul : aucune
-- table ni colonne existante n'est modifiée.
CREATE TABLE "video_asset" (
    "id" TEXT NOT NULL,
    "ownerUserId" TEXT NOT NULL,
    "originalUrl" TEXT NOT NULL,
    "sourcePath" TEXT,
    "kind" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'QUEUED',
    "fingerprint" TEXT NOT NULL,
    "productId" TEXT,
    "maxDurationMs" INTEGER,
    "uploadBytes" INTEGER,
    "receivedBytes" INTEGER NOT NULL DEFAULT 0,
    "moderation" TEXT,
    "durationMs" INTEGER,
    "width" INTEGER,
    "height" INTEGER,
    "hasAudio" BOOLEAN NOT NULL DEFAULT true,
    "renditions" JSONB NOT NULL DEFAULT '[]',
    "hlsUrl" TEXT,
    "fallbackUrl" TEXT,
    "posterUrl" TEXT,
    "sizeKb" INTEGER NOT NULL DEFAULT 0,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "progress" INTEGER NOT NULL DEFAULT 0,
    "error" TEXT,
    "startedAt" TIMESTAMP(3),
    "sourcePurgedAt" TIMESTAMP(3),
    "readyAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "video_asset_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "video_asset_originalUrl_key" ON "video_asset"("originalUrl");
CREATE INDEX "video_asset_status_createdAt_idx" ON "video_asset"("status", "createdAt");
CREATE INDEX "video_asset_fingerprint_idx" ON "video_asset"("fingerprint");
CREATE INDEX "video_asset_ownerUserId_createdAt_idx" ON "video_asset"("ownerUserId", "createdAt");
CREATE INDEX "video_asset_productId_kind_idx" ON "video_asset"("productId", "kind");
