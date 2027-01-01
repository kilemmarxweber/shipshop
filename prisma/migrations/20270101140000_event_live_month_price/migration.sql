-- Forfait mois des directs : 10 $ au départ, modifiable ensuite par l'admin.
ALTER TABLE "platform_fee_settings" ALTER COLUMN "liveMonthPassCents" SET DEFAULT 1000;
UPDATE "platform_fee_settings" SET "liveMonthPassCents" = 1000 WHERE "liveMonthPassCents" = 0;
