-- ShipDeal 2.0 — remboursement en attente de l'avance vendeur.
-- Une précommande annulée alors que le portefeuille du vendeur ne couvre pas
-- l'avance reste en attente de remboursement ; le vendeur a un délai, puis
-- ses boutiques sont suspendues jusqu'au remboursement de l'acheteur.
-- Migration ADDITIVE : colonnes nullables et un index.

-- AlterTable
ALTER TABLE "ship_deal" ADD COLUMN     "refundDueAt" TIMESTAMP(3),
ADD COLUMN     "refundDueDeadline" TIMESTAMP(3),
ADD COLUMN     "refundDueSuspendedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "shop" ADD COLUMN     "suspendedAt" TIMESTAMP(3),
ADD COLUMN     "suspendedReason" TEXT;

-- CreateIndex
CREATE INDEX "ship_deal_refundDueAt_idx" ON "ship_deal"("refundDueAt");
