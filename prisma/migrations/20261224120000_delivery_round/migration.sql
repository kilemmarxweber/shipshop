-- Ajout seulement : commandes d'une même tournée.
ALTER TABLE "order" ADD COLUMN "roundId" TEXT;
CREATE INDEX "order_roundId_idx" ON "order"("roundId");
