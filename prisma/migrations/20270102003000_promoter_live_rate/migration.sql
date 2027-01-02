-- ShopCreator : le Business fixe la part du promoteur quand il l'accepte, pour
-- ses ventes en live, et un seul taux pour tous ses articles en promotion.
-- Ajouts seulement : NULL partout, donc les accords déjà donnés gardent le taux
-- de chaque article.

-- AlterTable
ALTER TABLE "shop_promoter" ADD COLUMN     "liveCommissionBps" INTEGER;

-- AlterTable
ALTER TABLE "shop" ADD COLUMN     "promoterPromoBps" INTEGER;

-- Part convenue : 1 à 50 %. Articles en promotion : 0 (aucune part) à 50 %.
ALTER TABLE "shop_promoter" ADD CONSTRAINT "shop_promoter_live_bps_range_check"
  CHECK ("liveCommissionBps" IS NULL OR ("liveCommissionBps" >= 100 AND "liveCommissionBps" <= 5000));
ALTER TABLE "shop" ADD CONSTRAINT "shop_promoter_promo_bps_range_check"
  CHECK ("promoterPromoBps" IS NULL OR ("promoterPromoBps" >= 0 AND "promoterPromoBps" <= 5000));
