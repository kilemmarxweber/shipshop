-- Favoris (séparés des « J'aime ») et temps passé sur la fiche produit.
-- Ajouts uniquement : aucune table ni donnée existante modifiée.
-- AlterTable
ALTER TABLE "shop_boost" ADD COLUMN     "favorites" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "sheetSec" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "sheetVisits" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "boost_interaction" ADD COLUMN     "valueMs" INTEGER;

-- CreateTable
CREATE TABLE "product_favorite" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "product_favorite_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "product_sheet_visit" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "durationMs" INTEGER NOT NULL DEFAULT 0,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "product_sheet_visit_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "product_favorite_productId_createdAt_idx" ON "product_favorite"("productId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "product_favorite_userId_productId_key" ON "product_favorite"("userId", "productId");

-- CreateIndex
CREATE INDEX "product_sheet_visit_userId_productId_lastAt_idx" ON "product_sheet_visit"("userId", "productId", "lastAt");

-- CreateIndex
CREATE INDEX "product_sheet_visit_productId_idx" ON "product_sheet_visit"("productId");

-- CreateIndex
CREATE INDEX "product_sheet_visit_lastAt_idx" ON "product_sheet_visit"("lastAt");

-- AddForeignKey
ALTER TABLE "product_favorite" ADD CONSTRAINT "product_favorite_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_favorite" ADD CONSTRAINT "product_favorite_productId_fkey" FOREIGN KEY ("productId") REFERENCES "product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_sheet_visit" ADD CONSTRAINT "product_sheet_visit_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_sheet_visit" ADD CONSTRAINT "product_sheet_visit_productId_fkey" FOREIGN KEY ("productId") REFERENCES "product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

