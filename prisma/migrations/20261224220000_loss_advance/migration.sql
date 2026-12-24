ALTER TYPE "PlatformFeeKind" ADD VALUE 'LOSS_PENALTY';

ALTER TABLE "loss_claim"
  ADD COLUMN "repaidAt" TIMESTAMP(3),
  ADD COLUMN "penaltyCents" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "repaymentReference" TEXT;
