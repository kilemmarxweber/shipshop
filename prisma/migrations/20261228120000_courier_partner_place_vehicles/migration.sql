-- Livreur et partenaire : adresse détaillée, et un ou plusieurs moyens de transport.
-- Ajout seulement : les adresses libres et le véhicule déjà saisis sont gardés.
ALTER TABLE "courier"
  ADD COLUMN "cityId" TEXT,
  ADD COLUMN "commune" TEXT,
  ADD COLUMN "quartier" TEXT,
  ADD COLUMN "avenue" TEXT,
  ADD COLUMN "parcelle" TEXT,
  ADD COLUMN "vehicleTypes" TEXT[] DEFAULT ARRAY[]::TEXT[];

ALTER TABLE "courier_company"
  ADD COLUMN "cityId" TEXT,
  ADD COLUMN "commune" TEXT,
  ADD COLUMN "quartier" TEXT,
  ADD COLUMN "avenue" TEXT,
  ADD COLUMN "parcelle" TEXT,
  ADD COLUMN "lat" DOUBLE PRECISION,
  ADD COLUMN "lng" DOUBLE PRECISION,
  ADD COLUMN "vehicleTypes" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- Le véhicule déjà saisi devient le premier de la liste.
UPDATE "courier" SET "vehicleTypes" = ARRAY["vehicleType"] WHERE "vehicleType" IS NOT NULL;

CREATE INDEX "courier_cityId_idx" ON "courier"("cityId");
CREATE INDEX "courier_company_cityId_idx" ON "courier_company"("cityId");

ALTER TABLE "courier" ADD CONSTRAINT "courier_cityId_fkey"
  FOREIGN KEY ("cityId") REFERENCES "geo_city"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "courier_company" ADD CONSTRAINT "courier_company_cityId_fkey"
  FOREIGN KEY ("cityId") REFERENCES "geo_city"("id") ON DELETE SET NULL ON UPDATE CASCADE;
