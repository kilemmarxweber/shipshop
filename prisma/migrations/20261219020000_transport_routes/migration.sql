-- Transport entre villes : transporteurs, routes, moyens et tarifs.
-- CreateEnum
CREATE TYPE "TransportMode" AS ENUM ('BUS', 'VEHICLE', 'PLANE');

-- CreateEnum
CREATE TYPE "TransportRouteKind" AS ENUM ('REGIONAL', 'INTERCITY', 'INTERNATIONAL');

-- CreateTable
CREATE TABLE "transport_provider" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "modes" "TransportMode"[],
    "phone" TEXT,
    "note" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "transport_provider_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "transport_route" (
    "id" TEXT NOT NULL,
    "fromCityId" TEXT NOT NULL,
    "toCityId" TEXT NOT NULL,
    "kind" "TransportRouteKind" NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "transport_route_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "transport_rate" (
    "id" TEXT NOT NULL,
    "routeId" TEXT NOT NULL,
    "mode" "TransportMode" NOT NULL,
    "providerId" TEXT,
    "pricePerKgCents" INTEGER,
    "minCents" INTEGER NOT NULL DEFAULT 0,
    "currency" TEXT NOT NULL DEFAULT 'USD',
    "volumetricDivisor" INTEGER,
    "minDays" INTEGER,
    "maxDays" INTEGER,
    "validFrom" DATE,
    "validTo" DATE,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "transport_rate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "transport_mode_default" (
    "mode" "TransportMode" NOT NULL,
    "pricePerKgCents" INTEGER,
    "currency" TEXT NOT NULL DEFAULT 'USD',
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "transport_mode_default_pkey" PRIMARY KEY ("mode")
);

-- CreateIndex
CREATE UNIQUE INDEX "transport_provider_name_key" ON "transport_provider"("name");

-- CreateIndex
CREATE INDEX "transport_route_toCityId_idx" ON "transport_route"("toCityId");

-- CreateIndex
CREATE UNIQUE INDEX "transport_route_fromCityId_toCityId_key" ON "transport_route"("fromCityId", "toCityId");

-- CreateIndex
CREATE INDEX "transport_rate_routeId_isActive_idx" ON "transport_rate"("routeId", "isActive");

-- CreateIndex
CREATE INDEX "transport_rate_providerId_idx" ON "transport_rate"("providerId");

-- AddForeignKey
ALTER TABLE "transport_route" ADD CONSTRAINT "transport_route_fromCityId_fkey" FOREIGN KEY ("fromCityId") REFERENCES "geo_city"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transport_route" ADD CONSTRAINT "transport_route_toCityId_fkey" FOREIGN KEY ("toCityId") REFERENCES "geo_city"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transport_rate" ADD CONSTRAINT "transport_rate_routeId_fkey" FOREIGN KEY ("routeId") REFERENCES "transport_route"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transport_rate" ADD CONSTRAINT "transport_rate_providerId_fkey" FOREIGN KEY ("providerId") REFERENCES "transport_provider"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Tarifs généraux de départ : avion 2 USD/kg, bus 1,50 USD/kg, véhicule à fixer.
INSERT INTO "transport_mode_default" ("mode", "pricePerKgCents", "currency", "updatedAt") VALUES
  ('PLANE', 200, 'USD', CURRENT_TIMESTAMP),
  ('BUS', 150, 'USD', CURRENT_TIMESTAMP),
  ('VEHICLE', NULL, 'USD', CURRENT_TIMESTAMP)
ON CONFLICT DO NOTHING;
