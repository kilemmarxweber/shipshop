-- Forfaits : part d'un artiste sans compte, gardée par la plateforme pour la reverser.
ALTER TYPE "PlatformFeeKind" ADD VALUE IF NOT EXISTS 'LIVE_PASS_HELD';

ALTER TABLE "live_pass_share" ADD COLUMN "heldByPlatform" BOOLEAN NOT NULL DEFAULT false;
