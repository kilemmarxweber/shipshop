-- Bibliothèque de sons (créations ShipShop + sons libres vérifiés) et vidéo
-- des articles (recette d'animation + MP4 fabriqué en arrière-plan).
-- Ajouts seulement : aucune donnée existante n'est supprimée.

ALTER TABLE "soundtrack" ADD COLUMN "source" TEXT NOT NULL DEFAULT 'LEGACY';
ALTER TABLE "soundtrack" ADD COLUMN "sourceKey" TEXT;
ALTER TABLE "soundtrack" ADD COLUMN "genre" TEXT;
ALTER TABLE "soundtrack" ADD COLUMN "moods" TEXT[] DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "soundtrack" ADD COLUMN "bpm" INTEGER;
ALTER TABLE "soundtrack" ADD COLUMN "energy" INTEGER;
ALTER TABLE "soundtrack" ADD COLUMN "hookMs" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "soundtrack" ADD COLUMN "license" TEXT;
ALTER TABLE "soundtrack" ADD COLUMN "licenseUrl" TEXT;
ALTER TABLE "soundtrack" ADD COLUMN "creditUrl" TEXT;
ALTER TABLE "soundtrack" ADD COLUMN "trendScore" DOUBLE PRECISION NOT NULL DEFAULT 0;
CREATE UNIQUE INDEX "soundtrack_sourceKey_key" ON "soundtrack"("sourceKey");
CREATE INDEX "soundtrack_source_isActive_idx" ON "soundtrack"("source", "isActive");

-- Extraits attachés à un article (ancien fonctionnement) et sons de démo.
UPDATE "soundtrack" SET "source" = 'USER_CLIP' WHERE "mood" = 'product_clip';
UPDATE "soundtrack" SET "source" = 'SEED' WHERE "id" IN ('st-news', 'st-market', 'st-soft');

ALTER TABLE "product" ADD COLUMN "montage" JSONB;
ALTER TABLE "product" ADD COLUMN "montageVideoUrl" TEXT;
ALTER TABLE "product" ADD COLUMN "montageStatus" TEXT;

CREATE TABLE "media_job" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'QUEUED',
    "userId" TEXT NOT NULL,
    "productId" TEXT,
    "draftKey" TEXT,
    "fingerprint" TEXT NOT NULL,
    "spec" JSONB NOT NULL,
    "baseJobId" TEXT,
    "progress" INTEGER NOT NULL DEFAULT 0,
    "outputUrl" TEXT,
    "posterUrl" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "error" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "startedAt" TIMESTAMP(3),
    "doneAt" TIMESTAMP(3),

    CONSTRAINT "media_job_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "media_job_status_createdAt_idx" ON "media_job"("status", "createdAt");
CREATE INDEX "media_job_userId_draftKey_idx" ON "media_job"("userId", "draftKey");
CREATE INDEX "media_job_productId_idx" ON "media_job"("productId");
