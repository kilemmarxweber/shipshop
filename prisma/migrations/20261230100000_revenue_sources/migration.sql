ALTER TYPE "PlatformFeeKind" ADD VALUE IF NOT EXISTS 'BOOST';
ALTER TYPE "PlatformFeeKind" ADD VALUE IF NOT EXISTS 'PRO';
ALTER TYPE "PlatformFeeKind" ADD VALUE IF NOT EXISTS 'GIFT';
ALTER TYPE "PlatformFeeKind" ADD VALUE IF NOT EXISTS 'ADS';

ALTER TABLE "platform_fee" ADD COLUMN "sourceRef" TEXT;
CREATE UNIQUE INDEX "platform_fee_sourceRef_key" ON "platform_fee"("sourceRef");
ALTER TABLE "platform_fee" ADD COLUMN "note" TEXT;
