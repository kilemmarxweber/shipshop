-- ShopCreator : la vente va au dernier promoteur dont l'acheteur a ouvert le
-- lien (ou le produit dans son live) dans les 7 jours ; le taux est figé sur la
-- commande au paiement ; un promoteur ne présente une boutique en live qu'après
-- son accord. Ajouts seulement : aucune donnée existante n'est modifiée.

-- CreateEnum
CREATE TYPE "CreatorSource" AS ENUM ('LINK', 'LIVE');

-- CreateEnum
CREATE TYPE "ShopPromoterStatus" AS ENUM ('PENDING', 'ACCEPTED', 'REFUSED', 'REVOKED');

-- AlterTable
ALTER TABLE "creator_live" ADD COLUMN     "creatorPromo" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "order" ADD COLUMN     "creatorBps" INTEGER,
ADD COLUMN     "creatorLiveId" TEXT,
ADD COLUMN     "creatorSource" "CreatorSource";

-- Taux figé : 0 à 50 % comme sur le produit (CGU 18.1).
ALTER TABLE "order" ADD CONSTRAINT "order_creator_bps_range_check"
  CHECK ("creatorBps" IS NULL OR ("creatorBps" >= 0 AND "creatorBps" <= 5000));

-- CreateTable
CREATE TABLE "creator_visit" (
    "id" TEXT NOT NULL,
    "promoterId" TEXT NOT NULL,
    "buyerId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "source" "CreatorSource" NOT NULL,
    "liveId" TEXT,
    "openedAt" TIMESTAMP(3) NOT NULL,
    "opens" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "creator_visit_pkey" PRIMARY KEY ("id"),
    -- Jamais sa propre ouverture ; un live a toujours son identifiant.
    CONSTRAINT "creator_visit_not_self_check" CHECK ("promoterId" <> "buyerId"),
    CONSTRAINT "creator_visit_live_check" CHECK (("source" = 'LIVE') = ("liveId" IS NOT NULL))
);

-- CreateTable
CREATE TABLE "shop_promoter" (
    "id" TEXT NOT NULL,
    "shopId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "status" "ShopPromoterStatus" NOT NULL DEFAULT 'PENDING',
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "shop_promoter_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "creator_visit_buyerId_productId_openedAt_idx" ON "creator_visit"("buyerId", "productId", "openedAt");

-- CreateIndex
CREATE INDEX "creator_visit_promoterId_idx" ON "creator_visit"("promoterId");

-- CreateIndex
CREATE UNIQUE INDEX "creator_visit_buyerId_productId_promoterId_source_key" ON "creator_visit"("buyerId", "productId", "promoterId", "source");

-- CreateIndex
CREATE INDEX "shop_promoter_userId_status_idx" ON "shop_promoter"("userId", "status");

-- CreateIndex
CREATE INDEX "shop_promoter_shopId_status_idx" ON "shop_promoter"("shopId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "shop_promoter_shopId_userId_key" ON "shop_promoter"("shopId", "userId");

-- AddForeignKey
ALTER TABLE "creator_visit" ADD CONSTRAINT "creator_visit_promoterId_fkey" FOREIGN KEY ("promoterId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "creator_visit" ADD CONSTRAINT "creator_visit_buyerId_fkey" FOREIGN KEY ("buyerId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "creator_visit" ADD CONSTRAINT "creator_visit_productId_fkey" FOREIGN KEY ("productId") REFERENCES "product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shop_promoter" ADD CONSTRAINT "shop_promoter_shopId_fkey" FOREIGN KEY ("shopId") REFERENCES "shop"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shop_promoter" ADD CONSTRAINT "shop_promoter_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;
