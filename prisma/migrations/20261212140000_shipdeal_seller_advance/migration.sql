-- ShipDeal 2.0 — avance au vendeur vérifié.
-- Une boutique vérifiée reçoit le prix net de la précommande dès le paiement
-- pour préparer la commande ; l'avance est reprise si la précommande est
-- annulée ou remboursée. Migration ADDITIVE : colonnes nullables seulement.
-- Retour arrière : ALTER TABLE "ship_deal" DROP COLUMN … (les 5 colonnes).

-- AlterTable
ALTER TABLE "ship_deal" ADD COLUMN     "sellerAdvanceCents" INTEGER,
ADD COLUMN     "sellerAdvanceFeeBps" INTEGER,
ADD COLUMN     "sellerAdvanceFeeCents" INTEGER,
ADD COLUMN     "sellerAdvanceReclaimedAt" TIMESTAMP(3),
ADD COLUMN     "sellerAdvancedAt" TIMESTAMP(3);
