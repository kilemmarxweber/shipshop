ALTER TYPE "CompanyEntryKind" ADD VALUE 'LOSS_CHARGE';

CREATE TABLE "loss_claim" (
  "id" TEXT NOT NULL,
  "orderId" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "declaredById" TEXT NOT NULL,
  "type" TEXT NOT NULL,
  "note" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'NOTIFIED',
  "dueAt" TIMESTAMP(3) NOT NULL,
  "currency" TEXT NOT NULL,
  "amountCents" INTEGER NOT NULL,
  "replacementOrderId" TEXT,
  "invoiceNumber" TEXT,
  "invoicedAt" TIMESTAMP(3),
  "paidBy" TEXT,
  "paymentReference" TEXT,
  "buyerRefundedAt" TIMESTAMP(3),
  "cededToCompanyId" TEXT,
  "settledAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "loss_claim_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "loss_claim_orderId_key" ON "loss_claim"("orderId");
CREATE UNIQUE INDEX "loss_claim_replacementOrderId_key" ON "loss_claim"("replacementOrderId");
CREATE UNIQUE INDEX "loss_claim_invoiceNumber_key" ON "loss_claim"("invoiceNumber");
CREATE INDEX "loss_claim_companyId_status_idx" ON "loss_claim"("companyId", "status");
CREATE INDEX "loss_claim_status_dueAt_idx" ON "loss_claim"("status", "dueAt");

ALTER TABLE "loss_claim" ADD CONSTRAINT "loss_claim_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "order"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "loss_claim" ADD CONSTRAINT "loss_claim_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "courier_company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "loss_claim" ADD CONSTRAINT "loss_claim_replacementOrderId_fkey" FOREIGN KEY ("replacementOrderId") REFERENCES "order"("id") ON DELETE SET NULL ON UPDATE CASCADE;
