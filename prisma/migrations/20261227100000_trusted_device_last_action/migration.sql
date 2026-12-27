-- Appareils du portefeuille : dernière action validée avec le PIN et sa date.
ALTER TABLE "trusted_device" ADD COLUMN "lastAction" TEXT;
ALTER TABLE "trusted_device" ADD COLUMN "lastActionAt" TIMESTAMP(3);
