-- Portefeuille d'un partenaire de livraison : une ligne par course payée ou
-- par retrait. Le solde est la somme des lignes.
CREATE TYPE "CompanyEntryKind" AS ENUM ('DELIVERY', 'DELIVERY_REVERSAL', 'WITHDRAWAL', 'WITHDRAWAL_REVERSAL');

ALTER TABLE "withdrawal" ADD COLUMN "companyId" TEXT;
ALTER TABLE "withdrawal" ADD CONSTRAINT "withdrawal_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "courier_company"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "withdrawal_companyId_createdAt_idx" ON "withdrawal"("companyId", "createdAt");

CREATE TABLE "courier_company_entry" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "kind" "CompanyEntryKind" NOT NULL,
    "amountCents" INTEGER NOT NULL,
    "currency" TEXT NOT NULL,
    "orderId" TEXT,
    "courierId" TEXT,
    "withdrawalId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "courier_company_entry_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "courier_company_entry_withdrawalId_kind_key" ON "courier_company_entry"("withdrawalId", "kind");
CREATE INDEX "courier_company_entry_companyId_createdAt_idx" ON "courier_company_entry"("companyId", "createdAt");
CREATE INDEX "courier_company_entry_orderId_idx" ON "courier_company_entry"("orderId");
CREATE INDEX "courier_company_entry_courierId_idx" ON "courier_company_entry"("courierId");
ALTER TABLE "courier_company_entry" ADD CONSTRAINT "courier_company_entry_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "courier_company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "courier_company_entry" ADD CONSTRAINT "courier_company_entry_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "order"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "courier_company_entry" ADD CONSTRAINT "courier_company_entry_courierId_fkey" FOREIGN KEY ("courierId") REFERENCES "courier"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "courier_company_entry" ADD CONSTRAINT "courier_company_entry_withdrawalId_fkey" FOREIGN KEY ("withdrawalId") REFERENCES "withdrawal"("id") ON DELETE SET NULL ON UPDATE CASCADE;
