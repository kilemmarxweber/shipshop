-- Livreurs : plusieurs zones de livraison, et origine du compte créé par une
-- organisation (mot de passe provisoire). Aucune donnée existante n'est
-- supprimée : `courier.zoneId` reste la zone principale.

CREATE TABLE "courier_zone" (
    "courierId" TEXT NOT NULL,
    "zoneId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "courier_zone_pkey" PRIMARY KEY ("courierId","zoneId")
);
CREATE INDEX "courier_zone_zoneId_idx" ON "courier_zone"("zoneId");
ALTER TABLE "courier_zone" ADD CONSTRAINT "courier_zone_courierId_fkey" FOREIGN KEY ("courierId") REFERENCES "courier"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "courier_zone" ADD CONSTRAINT "courier_zone_zoneId_fkey" FOREIGN KEY ("zoneId") REFERENCES "delivery_zone"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- La zone actuelle de chaque livreur devient sa première zone.
INSERT INTO "courier_zone" ("courierId", "zoneId")
SELECT "id", "zoneId" FROM "courier" WHERE "zoneId" IS NOT NULL
ON CONFLICT DO NOTHING;

ALTER TABLE "courier" ADD COLUMN "accountProvisionedAt" TIMESTAMP(3);
ALTER TABLE "courier" ADD COLUMN "accountProvisionedByCompanyId" TEXT;
ALTER TABLE "courier" ADD CONSTRAINT "courier_accountProvisionedByCompanyId_fkey" FOREIGN KEY ("accountProvisionedByCompanyId") REFERENCES "courier_company"("id") ON DELETE SET NULL ON UPDATE CASCADE;
