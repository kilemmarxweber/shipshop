-- Bibliothèque musicale de l'éditeur vidéo : licence vérifiée à la source,
-- retrait d'un son, et mixage musique + vidéo en arrière-plan.
-- Ajouts seulement : aucune colonne existante n'est modifiée.

ALTER TABLE "soundtrack"
  ADD COLUMN "provider" TEXT,
  ADD COLUMN "creatorUrl" TEXT,
  ADD COLUMN "audioSourceUrl" TEXT,
  ADD COLUMN "licenseVersion" TEXT,
  ADD COLUMN "verification" TEXT NOT NULL DEFAULT 'UNVERIFIED',
  ADD COLUMN "verifiedAt" TIMESTAMP(3),
  ADD COLUMN "blockedAt" TIMESTAMP(3),
  ADD COLUMN "blockedReason" TEXT;

CREATE TABLE "video_mix" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "productId" TEXT,
    "draftKey" TEXT,
    "originalUrl" TEXT NOT NULL,
    "soundtrackId" TEXT NOT NULL,
    "musicStartMs" INTEGER NOT NULL DEFAULT 0,
    "musicVolume" INTEGER NOT NULL DEFAULT 100,
    "originalVolume" INTEGER NOT NULL DEFAULT 100,
    "fadeIn" BOOLEAN NOT NULL DEFAULT true,
    "fadeOut" BOOLEAN NOT NULL DEFAULT true,
    "status" TEXT NOT NULL DEFAULT 'QUEUED',
    "outputUrl" TEXT,
    "attribution" JSONB NOT NULL DEFAULT '{}',
    "fingerprint" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "progress" INTEGER NOT NULL DEFAULT 0,
    "error" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "video_mix_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "video_mix_productId_idx" ON "video_mix"("productId");
CREATE INDEX "video_mix_status_createdAt_idx" ON "video_mix"("status", "createdAt");
CREATE INDEX "video_mix_soundtrackId_idx" ON "video_mix"("soundtrackId");

ALTER TABLE "video_mix" ADD CONSTRAINT "video_mix_soundtrackId_fkey"
  FOREIGN KEY ("soundtrackId") REFERENCES "soundtrack"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
