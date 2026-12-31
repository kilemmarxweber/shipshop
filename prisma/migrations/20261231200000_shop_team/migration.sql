-- Équipe par boutique (phase 4) : rôles indépendants pour chaque boutique.
-- Le propriétaire reste shop."ownerUserId" ; rien n'est modifié dans les tables existantes.

-- CreateEnum
CREATE TYPE "ShopRole" AS ENUM ('ADMIN', 'MANAGER', 'PRODUCT_MANAGER', 'STOCK_MANAGER', 'ORDER_MANAGER', 'VIEWER');

-- CreateEnum
CREATE TYPE "ShopMemberStatus" AS ENUM ('INVITED', 'ACTIVE');

-- CreateTable
CREATE TABLE "shop_member" (
    "id" TEXT NOT NULL,
    "shopId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "role" "ShopRole" NOT NULL,
    "status" "ShopMemberStatus" NOT NULL DEFAULT 'INVITED',
    "invitedById" TEXT,
    "invitedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "acceptedAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "shop_member_pkey" PRIMARY KEY ("id"),
    -- Actif = accepté : jamais de droits sans acceptation.
    CONSTRAINT "shop_member_active_accepted_check" CHECK ("status" <> 'ACTIVE' OR "acceptedAt" IS NOT NULL)
);

-- CreateTable
CREATE TABLE "shop_member_event" (
    "id" TEXT NOT NULL,
    "shopId" TEXT NOT NULL,
    "actorUserId" TEXT,
    "targetUserId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "role" TEXT,
    "previousRole" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "shop_member_event_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "shop_member_shopId_userId_key" ON "shop_member"("shopId", "userId");

-- CreateIndex
CREATE INDEX "shop_member_userId_status_idx" ON "shop_member"("userId", "status");

-- CreateIndex
CREATE INDEX "shop_member_event_shopId_createdAt_idx" ON "shop_member_event"("shopId", "createdAt");

-- AddForeignKey
ALTER TABLE "shop_member" ADD CONSTRAINT "shop_member_shopId_fkey" FOREIGN KEY ("shopId") REFERENCES "shop"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shop_member" ADD CONSTRAINT "shop_member_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;
