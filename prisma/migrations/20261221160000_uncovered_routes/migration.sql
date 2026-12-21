-- Trajets demandés par des clients sans route ouverte : un compteur par trajet.
CREATE TABLE "uncovered_route" (
    "fromCityId" TEXT NOT NULL,
    "toCityId" TEXT NOT NULL,
    "requests" INTEGER NOT NULL DEFAULT 1,
    "firstAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "uncovered_route_pkey" PRIMARY KEY ("fromCityId","toCityId")
);
CREATE INDEX "uncovered_route_lastAt_idx" ON "uncovered_route"("lastAt");
ALTER TABLE "uncovered_route" ADD CONSTRAINT "uncovered_route_fromCityId_fkey" FOREIGN KEY ("fromCityId") REFERENCES "geo_city"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "uncovered_route" ADD CONSTRAINT "uncovered_route_toCityId_fkey" FOREIGN KEY ("toCityId") REFERENCES "geo_city"("id") ON DELETE CASCADE ON UPDATE CASCADE;
