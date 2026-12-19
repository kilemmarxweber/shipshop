-- Référentiel géographique (pays, provinces, villes), ville des zones et des
-- boutiques, adresses enregistrées des clients. Aucune commande n'est modifiée.

-- CreateTable
CREATE TABLE "geo_country" (
    "iso2" TEXT NOT NULL,
    "iso3" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "currency" TEXT NOT NULL,
    "dialCode" TEXT NOT NULL,
    "timezone" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "geo_country_pkey" PRIMARY KEY ("iso2")
);

-- CreateTable
CREATE TABLE "geo_province" (
    "id" TEXT NOT NULL,
    "countryIso" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "timezone" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "geo_province_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "geo_city" (
    "id" TEXT NOT NULL,
    "countryIso" TEXT NOT NULL,
    "provinceId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "lat" DOUBLE PRECISION NOT NULL,
    "lng" DOUBLE PRECISION NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "geo_city_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "geo_country_iso3_key" ON "geo_country"("iso3");

-- CreateIndex
CREATE UNIQUE INDEX "geo_province_countryIso_name_key" ON "geo_province"("countryIso", "name");

-- CreateIndex
CREATE INDEX "geo_city_provinceId_idx" ON "geo_city"("provinceId");

-- CreateIndex
CREATE UNIQUE INDEX "geo_city_countryIso_slug_key" ON "geo_city"("countryIso", "slug");

-- AddForeignKey
ALTER TABLE "geo_province" ADD CONSTRAINT "geo_province_countryIso_fkey" FOREIGN KEY ("countryIso") REFERENCES "geo_country"("iso2") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "geo_city" ADD CONSTRAINT "geo_city_countryIso_fkey" FOREIGN KEY ("countryIso") REFERENCES "geo_country"("iso2") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "geo_city" ADD CONSTRAINT "geo_city_provinceId_fkey" FOREIGN KEY ("provinceId") REFERENCES "geo_province"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Données initiales (src/lib/geo/referential.ts)
INSERT INTO "geo_country" ("iso2", "iso3", "name", "currency", "dialCode", "timezone", "updatedAt") VALUES
('CD', 'COD', 'RD Congo', 'CDF', '+243', 'Africa/Kinshasa', CURRENT_TIMESTAMP),
('AO', 'AGO', 'Angola', 'AOA', '+244', 'Africa/Luanda', CURRENT_TIMESTAMP),
('CG', 'COG', 'Congo-Brazzaville', 'XAF', '+242', 'Africa/Brazzaville', CURRENT_TIMESTAMP);

INSERT INTO "geo_province" ("id", "countryIso", "name", "timezone", "updatedAt") VALUES
('CD-KN', 'CD', 'Kinshasa', NULL, CURRENT_TIMESTAMP),
('CD-BC', 'CD', 'Kongo-Central', NULL, CURRENT_TIMESTAMP),
('CD-KG', 'CD', 'Kwango', NULL, CURRENT_TIMESTAMP),
('CD-KL', 'CD', 'Kwilu', NULL, CURRENT_TIMESTAMP),
('CD-MN', 'CD', 'Mai-Ndombe', NULL, CURRENT_TIMESTAMP),
('CD-EQ', 'CD', 'Équateur', NULL, CURRENT_TIMESTAMP),
('CD-MO', 'CD', 'Mongala', NULL, CURRENT_TIMESTAMP),
('CD-NU', 'CD', 'Nord-Ubangi', NULL, CURRENT_TIMESTAMP),
('CD-SU', 'CD', 'Sud-Ubangi', NULL, CURRENT_TIMESTAMP),
('CD-TU', 'CD', 'Tshuapa', NULL, CURRENT_TIMESTAMP),
('CD-KS', 'CD', 'Kasaï', 'Africa/Lubumbashi', CURRENT_TIMESTAMP),
('CD-KC', 'CD', 'Kasaï-Central', 'Africa/Lubumbashi', CURRENT_TIMESTAMP),
('CD-KE', 'CD', 'Kasaï-Oriental', 'Africa/Lubumbashi', CURRENT_TIMESTAMP),
('CD-LO', 'CD', 'Lomami', 'Africa/Lubumbashi', CURRENT_TIMESTAMP),
('CD-SA', 'CD', 'Sankuru', 'Africa/Lubumbashi', CURRENT_TIMESTAMP),
('CD-HK', 'CD', 'Haut-Katanga', 'Africa/Lubumbashi', CURRENT_TIMESTAMP),
('CD-LU', 'CD', 'Lualaba', 'Africa/Lubumbashi', CURRENT_TIMESTAMP),
('CD-HL', 'CD', 'Haut-Lomami', 'Africa/Lubumbashi', CURRENT_TIMESTAMP),
('CD-TA', 'CD', 'Tanganyika', 'Africa/Lubumbashi', CURRENT_TIMESTAMP),
('CD-MA', 'CD', 'Maniema', 'Africa/Lubumbashi', CURRENT_TIMESTAMP),
('CD-NK', 'CD', 'Nord-Kivu', 'Africa/Lubumbashi', CURRENT_TIMESTAMP),
('CD-SK', 'CD', 'Sud-Kivu', 'Africa/Lubumbashi', CURRENT_TIMESTAMP),
('CD-IT', 'CD', 'Ituri', 'Africa/Lubumbashi', CURRENT_TIMESTAMP),
('CD-TO', 'CD', 'Tshopo', 'Africa/Lubumbashi', CURRENT_TIMESTAMP),
('CD-BU', 'CD', 'Bas-Uele', 'Africa/Lubumbashi', CURRENT_TIMESTAMP),
('CD-HU', 'CD', 'Haut-Uele', 'Africa/Lubumbashi', CURRENT_TIMESTAMP),
('AO-LUA', 'AO', 'Luanda', NULL, CURRENT_TIMESTAMP),
('AO-CAB', 'AO', 'Cabinda', NULL, CURRENT_TIMESTAMP),
('AO-ZAI', 'AO', 'Zaire', NULL, CURRENT_TIMESTAMP),
('AO-UIG', 'AO', 'Uíge', NULL, CURRENT_TIMESTAMP),
('AO-LNO', 'AO', 'Lunda-Norte', NULL, CURRENT_TIMESTAMP),
('AO-BGU', 'AO', 'Benguela', NULL, CURRENT_TIMESTAMP),
('AO-HUA', 'AO', 'Huambo', NULL, CURRENT_TIMESTAMP),
('AO-HUI', 'AO', 'Huíla', NULL, CURRENT_TIMESTAMP),
('CG-BZV', 'CG', 'Brazzaville', NULL, CURRENT_TIMESTAMP),
('CG-16', 'CG', 'Pointe-Noire', NULL, CURRENT_TIMESTAMP),
('CG-9', 'CG', 'Niari', NULL, CURRENT_TIMESTAMP),
('CG-13', 'CG', 'Sangha', NULL, CURRENT_TIMESTAMP),
('CG-8', 'CG', 'Cuvette', NULL, CURRENT_TIMESTAMP),
('CG-7', 'CG', 'Likouala', NULL, CURRENT_TIMESTAMP);

INSERT INTO "geo_city" ("id", "countryIso", "provinceId", "name", "slug", "lat", "lng", "updatedAt") VALUES
('CD-KINSHASA', 'CD', 'CD-KN', 'Kinshasa', 'kinshasa', -4.325, 15.322, CURRENT_TIMESTAMP),
('CD-MATADI', 'CD', 'CD-BC', 'Matadi', 'matadi', -5.817, 13.45, CURRENT_TIMESTAMP),
('CD-BOMA', 'CD', 'CD-BC', 'Boma', 'boma', -5.854, 13.053, CURRENT_TIMESTAMP),
('CD-MUANDA', 'CD', 'CD-BC', 'Muanda', 'muanda', -5.933, 12.35, CURRENT_TIMESTAMP),
('CD-MBANZA-NGUNGU', 'CD', 'CD-BC', 'Mbanza-Ngungu', 'mbanza-ngungu', -5.258, 14.858, CURRENT_TIMESTAMP),
('CD-KENGE', 'CD', 'CD-KG', 'Kenge', 'kenge', -4.806, 17.042, CURRENT_TIMESTAMP),
('CD-BANDUNDU', 'CD', 'CD-KL', 'Bandundu', 'bandundu', -3.316, 17.367, CURRENT_TIMESTAMP),
('CD-KIKWIT', 'CD', 'CD-KL', 'Kikwit', 'kikwit', -5.041, 18.816, CURRENT_TIMESTAMP),
('CD-INONGO', 'CD', 'CD-MN', 'Inongo', 'inongo', -1.95, 18.267, CURRENT_TIMESTAMP),
('CD-MBANDAKA', 'CD', 'CD-EQ', 'Mbandaka', 'mbandaka', 0.049, 18.26, CURRENT_TIMESTAMP),
('CD-LISALA', 'CD', 'CD-MO', 'Lisala', 'lisala', 2.15, 21.517, CURRENT_TIMESTAMP),
('CD-BUMBA', 'CD', 'CD-MO', 'Bumba', 'bumba', 2.185, 22.47, CURRENT_TIMESTAMP),
('CD-GBADOLITE', 'CD', 'CD-NU', 'Gbadolite', 'gbadolite', 4.279, 21.003, CURRENT_TIMESTAMP),
('CD-GEMENA', 'CD', 'CD-SU', 'Gemena', 'gemena', 3.25, 19.767, CURRENT_TIMESTAMP),
('CD-ZONGO', 'CD', 'CD-SU', 'Zongo', 'zongo', 4.343, 18.594, CURRENT_TIMESTAMP),
('CD-BOENDE', 'CD', 'CD-TU', 'Boende', 'boende', -0.217, 20.867, CURRENT_TIMESTAMP),
('CD-TSHIKAPA', 'CD', 'CD-KS', 'Tshikapa', 'tshikapa', -6.417, 20.8, CURRENT_TIMESTAMP),
('CD-KANANGA', 'CD', 'CD-KC', 'Kananga', 'kananga', -5.896, 22.417, CURRENT_TIMESTAMP),
('CD-MBUJI-MAYI', 'CD', 'CD-KE', 'Mbuji-Mayi', 'mbuji-mayi', -6.136, 23.59, CURRENT_TIMESTAMP),
('CD-KABINDA', 'CD', 'CD-LO', 'Kabinda', 'kabinda', -6.138, 24.48, CURRENT_TIMESTAMP),
('CD-MWENE-DITU', 'CD', 'CD-LO', 'Mwene-Ditu', 'mwene-ditu', -7, 23.45, CURRENT_TIMESTAMP),
('CD-LUSAMBO', 'CD', 'CD-SA', 'Lusambo', 'lusambo', -4.967, 23.433, CURRENT_TIMESTAMP),
('CD-LODJA', 'CD', 'CD-SA', 'Lodja', 'lodja', -3.483, 23.433, CURRENT_TIMESTAMP),
('CD-LUBUMBASHI', 'CD', 'CD-HK', 'Lubumbashi', 'lubumbashi', -11.664, 27.483, CURRENT_TIMESTAMP),
('CD-LIKASI', 'CD', 'CD-HK', 'Likasi', 'likasi', -10.983, 26.733, CURRENT_TIMESTAMP),
('CD-KASUMBALESA', 'CD', 'CD-HK', 'Kasumbalesa', 'kasumbalesa', -12.2, 27.8, CURRENT_TIMESTAMP),
('CD-KOLWEZI', 'CD', 'CD-LU', 'Kolwezi', 'kolwezi', -10.717, 25.467, CURRENT_TIMESTAMP),
('CD-KAMINA', 'CD', 'CD-HL', 'Kamina', 'kamina', -8.738, 24.99, CURRENT_TIMESTAMP),
('CD-KALEMIE', 'CD', 'CD-TA', 'Kalemie', 'kalemie', -5.947, 29.194, CURRENT_TIMESTAMP),
('CD-KINDU', 'CD', 'CD-MA', 'Kindu', 'kindu', -2.95, 25.95, CURRENT_TIMESTAMP),
('CD-GOMA', 'CD', 'CD-NK', 'Goma', 'goma', -1.679, 29.222, CURRENT_TIMESTAMP),
('CD-BUTEMBO', 'CD', 'CD-NK', 'Butembo', 'butembo', 0.142, 29.291, CURRENT_TIMESTAMP),
('CD-BENI', 'CD', 'CD-NK', 'Beni', 'beni', 0.491, 29.473, CURRENT_TIMESTAMP),
('CD-BUKAVU', 'CD', 'CD-SK', 'Bukavu', 'bukavu', -2.508, 28.861, CURRENT_TIMESTAMP),
('CD-UVIRA', 'CD', 'CD-SK', 'Uvira', 'uvira', -3.395, 29.138, CURRENT_TIMESTAMP),
('CD-BUNIA', 'CD', 'CD-IT', 'Bunia', 'bunia', 1.566, 30.25, CURRENT_TIMESTAMP),
('CD-KISANGANI', 'CD', 'CD-TO', 'Kisangani', 'kisangani', 0.515, 25.191, CURRENT_TIMESTAMP),
('CD-BUTA', 'CD', 'CD-BU', 'Buta', 'buta', 2.786, 24.73, CURRENT_TIMESTAMP),
('CD-ISIRO', 'CD', 'CD-HU', 'Isiro', 'isiro', 2.774, 27.616, CURRENT_TIMESTAMP),
('AO-LUANDA', 'AO', 'AO-LUA', 'Luanda', 'luanda', -8.839, 13.289, CURRENT_TIMESTAMP),
('AO-CABINDA', 'AO', 'AO-CAB', 'Cabinda', 'cabinda', -5.55, 12.2, CURRENT_TIMESTAMP),
('AO-MBANZA-KONGO', 'AO', 'AO-ZAI', 'Mbanza Kongo', 'mbanza-kongo', -6.267, 14.24, CURRENT_TIMESTAMP),
('AO-SOYO', 'AO', 'AO-ZAI', 'Soyo', 'soyo', -6.134, 12.369, CURRENT_TIMESTAMP),
('AO-UIGE', 'AO', 'AO-UIG', 'Uíge', 'uige', -7.609, 15.061, CURRENT_TIMESTAMP),
('AO-DUNDO', 'AO', 'AO-LNO', 'Dundo', 'dundo', -7.38, 20.835, CURRENT_TIMESTAMP),
('AO-BENGUELA', 'AO', 'AO-BGU', 'Benguela', 'benguela', -12.576, 13.405, CURRENT_TIMESTAMP),
('AO-HUAMBO', 'AO', 'AO-HUA', 'Huambo', 'huambo', -12.776, 15.739, CURRENT_TIMESTAMP),
('AO-LUBANGO', 'AO', 'AO-HUI', 'Lubango', 'lubango', -14.917, 13.492, CURRENT_TIMESTAMP),
('CG-BRAZZAVILLE', 'CG', 'CG-BZV', 'Brazzaville', 'brazzaville', -4.263, 15.243, CURRENT_TIMESTAMP),
('CG-POINTE-NOIRE', 'CG', 'CG-16', 'Pointe-Noire', 'pointe-noire', -4.779, 11.863, CURRENT_TIMESTAMP),
('CG-DOLISIE', 'CG', 'CG-9', 'Dolisie', 'dolisie', -4.199, 12.667, CURRENT_TIMESTAMP),
('CG-OUESSO', 'CG', 'CG-13', 'Ouesso', 'ouesso', 1.614, 16.052, CURRENT_TIMESTAMP),
('CG-OWANDO', 'CG', 'CG-8', 'Owando', 'owando', -0.482, 15.9, CURRENT_TIMESTAMP),
('CG-IMPFONDO', 'CG', 'CG-7', 'Impfondo', 'impfondo', 1.618, 18.062, CURRENT_TIMESTAMP);

-- Zones existantes : toutes à Kinshasa (seule ville desservie jusqu'ici)
ALTER TABLE "delivery_zone" ADD COLUMN "cityId" TEXT;
UPDATE "delivery_zone" SET "cityId" = 'CD-KINSHASA';
ALTER TABLE "delivery_zone" ALTER COLUMN "cityId" SET NOT NULL;

-- AlterTable
ALTER TABLE "shop" ADD COLUMN     "address" TEXT,
ADD COLUMN     "cityId" TEXT,
ADD COLUMN     "commune" TEXT,
ADD COLUMN     "quartier" TEXT;

-- Boutiques existantes : ville de RDC la plus proche, à 60 km au plus. Sinon null.
UPDATE "shop" s SET "cityId" = n."id"
FROM (
  SELECT DISTINCT ON (x."id") x."id" AS "shopId", c."id", c."km"
  FROM "shop" x
  CROSS JOIN LATERAL (
    SELECT g."id", 6371 * 2 * asin(least(1, sqrt(
      power(sin(radians(g."lat" - x."lat") / 2), 2) +
      cos(radians(x."lat")) * cos(radians(g."lat")) * power(sin(radians(g."lng" - x."lng") / 2), 2)
    ))) AS "km"
    FROM "geo_city" g WHERE g."countryIso" = 'CD'
  ) c
  ORDER BY x."id", c."km"
) n
WHERE n."shopId" = s."id" AND n."km" <= 60;

-- DropIndex
DROP INDEX "delivery_zone_commune_key";

-- AlterTable
ALTER TABLE "order" ADD COLUMN     "deliveryCityId" TEXT;

-- CreateTable
CREATE TABLE "user_address" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "label" TEXT,
    "cityId" TEXT NOT NULL,
    "commune" TEXT,
    "quartier" TEXT,
    "avenue" TEXT,
    "parcelle" TEXT,
    "lat" DOUBLE PRECISION,
    "lng" DOUBLE PRECISION,
    "contactPhone" TEXT,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "user_address_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "user_address_userId_createdAt_idx" ON "user_address"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "shop_cityId_idx" ON "shop"("cityId");

-- CreateIndex
CREATE UNIQUE INDEX "delivery_zone_cityId_commune_key" ON "delivery_zone"("cityId", "commune");

-- CreateIndex
CREATE INDEX "order_deliveryCityId_idx" ON "order"("deliveryCityId");

-- AddForeignKey
ALTER TABLE "shop" ADD CONSTRAINT "shop_cityId_fkey" FOREIGN KEY ("cityId") REFERENCES "geo_city"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_address" ADD CONSTRAINT "user_address_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_address" ADD CONSTRAINT "user_address_cityId_fkey" FOREIGN KEY ("cityId") REFERENCES "geo_city"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "delivery_zone" ADD CONSTRAINT "delivery_zone_cityId_fkey" FOREIGN KEY ("cityId") REFERENCES "geo_city"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order" ADD CONSTRAINT "order_deliveryCityId_fkey" FOREIGN KEY ("deliveryCityId") REFERENCES "geo_city"("id") ON DELETE SET NULL ON UPDATE CASCADE;
