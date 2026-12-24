-- Tour de rôle des livreurs : compter les courses, et garder la société annoncée.
CREATE INDEX "mission_assignment_courierId_startedAt_idx" ON "mission_assignment"("courierId", "startedAt");

CREATE TABLE "delivery_quote_hold" (
    "buyerId" TEXT NOT NULL,
    "shopId" TEXT NOT NULL,
    "cityId" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "delivery_quote_hold_pkey" PRIMARY KEY ("buyerId","shopId","cityId")
);
