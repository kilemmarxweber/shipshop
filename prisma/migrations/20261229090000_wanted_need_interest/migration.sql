-- « Je cherche » : articles les plus recherchés et « Moi aussi ».
-- Ajout seulement : aucune demande existante n'est modifiée ici. Les demandes
-- déjà ouvertes sont rangées par l'application (sweepWanted, wanted-timeout.ts).

-- AlterTable
ALTER TABLE "wanted_request" ADD COLUMN     "needId" TEXT,
ADD COLUMN     "quantity" INTEGER;

-- CreateTable
CREATE TABLE "wanted_need" (
    "id" TEXT NOT NULL,
    "titleKey" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "condition" "WantedCondition" NOT NULL,
    "cityKey" TEXT NOT NULL,
    "requestCount" INTEGER NOT NULL DEFAULT 0,
    "interestCount" INTEGER NOT NULL DEFAULT 0,
    "budgetMinCents" INTEGER,
    "budgetMaxCents" INTEGER,
    "lastRequestAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "activeSince" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "score" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "wanted_need_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "wanted_interest" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "needId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "wanted_interest_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "wanted_need_score_id_idx" ON "wanted_need"("score" DESC, "id" DESC);

-- CreateIndex
CREATE INDEX "wanted_need_category_score_id_idx" ON "wanted_need"("category", "score" DESC, "id" DESC);

-- CreateIndex
CREATE INDEX "wanted_need_cityKey_score_id_idx" ON "wanted_need"("cityKey", "score" DESC, "id" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "wanted_need_titleKey_category_condition_cityKey_key" ON "wanted_need"("titleKey", "category", "condition", "cityKey");

-- CreateIndex
CREATE INDEX "wanted_interest_needId_createdAt_idx" ON "wanted_interest"("needId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "wanted_interest_userId_needId_key" ON "wanted_interest"("userId", "needId");

-- CreateIndex
CREATE INDEX "wanted_request_status_expiresAt_idx" ON "wanted_request"("status", "expiresAt");

-- CreateIndex
CREATE INDEX "wanted_request_needId_status_createdAt_idx" ON "wanted_request"("needId", "status", "createdAt");

-- AddForeignKey
ALTER TABLE "wanted_request" ADD CONSTRAINT "wanted_request_needId_fkey" FOREIGN KEY ("needId") REFERENCES "wanted_need"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "wanted_interest" ADD CONSTRAINT "wanted_interest_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "wanted_interest" ADD CONSTRAINT "wanted_interest_needId_fkey" FOREIGN KEY ("needId") REFERENCES "wanted_need"("id") ON DELETE CASCADE ON UPDATE CASCADE;

