-- Stories vendeur (24 h). Additif uniquement.
-- CreateTable
CREATE TABLE "shop_story" (
    "id" TEXT NOT NULL,
    "shopId" TEXT NOT NULL,
    "authorUserId" TEXT,
    "mediaUrl" TEXT NOT NULL,
    "caption" TEXT,
    "productId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "shop_story_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "shop_story_shopId_expiresAt_idx" ON "shop_story"("shopId", "expiresAt");

-- AddForeignKey
ALTER TABLE "shop_story" ADD CONSTRAINT "shop_story_shopId_fkey" FOREIGN KEY ("shopId") REFERENCES "shop"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shop_story" ADD CONSTRAINT "shop_story_authorUserId_fkey" FOREIGN KEY ("authorUserId") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;
