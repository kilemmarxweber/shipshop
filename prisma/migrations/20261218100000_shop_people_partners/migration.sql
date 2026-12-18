-- Gestion des utilisateurs : partenaires de livraison (fiche, statut, responsables)
-- et notes internes des boutiques sur leurs clients. Ajouts seulement.

-- AlterTable
ALTER TABLE "courier_company" ADD COLUMN     "address" TEXT,
ADD COLUMN     "contactName" TEXT,
ADD COLUMN     "coverage" TEXT,
ADD COLUMN     "endedAt" TIMESTAMP(3),
ADD COLUMN     "logoUrl" TEXT,
ADD COLUMN     "statusReason" TEXT,
ADD COLUMN     "suspendedAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "courier_company_member" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "role" TEXT NOT NULL DEFAULT 'manager',
    "addedByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "courier_company_member_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "shop_customer_note" (
    "id" TEXT NOT NULL,
    "shopId" TEXT NOT NULL,
    "customerUserId" TEXT NOT NULL,
    "authorUserId" TEXT,
    "body" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "shop_customer_note_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "courier_company_member_userId_idx" ON "courier_company_member"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "courier_company_member_companyId_userId_key" ON "courier_company_member"("companyId", "userId");

-- CreateIndex
CREATE INDEX "shop_customer_note_shopId_customerUserId_createdAt_idx" ON "shop_customer_note"("shopId", "customerUserId", "createdAt");

-- AddForeignKey
ALTER TABLE "courier_company_member" ADD CONSTRAINT "courier_company_member_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "courier_company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "courier_company_member" ADD CONSTRAINT "courier_company_member_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shop_customer_note" ADD CONSTRAINT "shop_customer_note_shopId_fkey" FOREIGN KEY ("shopId") REFERENCES "shop"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shop_customer_note" ADD CONSTRAINT "shop_customer_note_customerUserId_fkey" FOREIGN KEY ("customerUserId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shop_customer_note" ADD CONSTRAINT "shop_customer_note_authorUserId_fkey" FOREIGN KEY ("authorUserId") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

