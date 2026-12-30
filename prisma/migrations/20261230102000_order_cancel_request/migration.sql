CREATE TABLE "order_cancel_request" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "requesterId" TEXT NOT NULL,
    "requesterRole" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "restoreStock" BOOLEAN NOT NULL DEFAULT true,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "decisionNote" TEXT,
    "closedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "order_cancel_request_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "order_cancel_request_status_createdAt_idx" ON "order_cancel_request"("status", "createdAt");
CREATE INDEX "order_cancel_request_orderId_idx" ON "order_cancel_request"("orderId");
-- Une seule demande ouverte par commande.
CREATE UNIQUE INDEX "order_cancel_request_one_open" ON "order_cancel_request"("orderId") WHERE "status" IN ('PENDING', 'APPROVED');

ALTER TABLE "order_cancel_request" ADD CONSTRAINT "order_cancel_request_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "order"("id") ON DELETE CASCADE ON UPDATE CASCADE;
