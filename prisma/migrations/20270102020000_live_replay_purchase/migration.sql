-- Revoir un événement passé contre un prix, sans billet ni forfait.
ALTER TYPE "LivePassKind" ADD VALUE 'REPLAY';

ALTER TABLE "live_pass" ADD COLUMN "eventId" TEXT;
ALTER TABLE "platform_fee_settings" ADD COLUMN "liveReplayCents" INTEGER NOT NULL DEFAULT 200;

-- Un seul achat par compte et par événement (eventId vide pour les forfaits).
CREATE UNIQUE INDEX "live_pass_userId_eventId_key" ON "live_pass"("userId", "eventId");

ALTER TABLE "live_pass" ADD CONSTRAINT "live_pass_eventId_fkey"
  FOREIGN KEY ("eventId") REFERENCES "event"("id") ON DELETE SET NULL ON UPDATE CASCADE;
