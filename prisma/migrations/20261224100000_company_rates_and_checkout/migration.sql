-- Ajouts seulement : tarifs des sociétés de livraison et commande principale.
ALTER TABLE "order" ADD COLUMN "deliveryCompanyId" TEXT, ADD COLUMN "checkoutId" TEXT;
ALTER TABLE "shop_handover" ADD COLUMN "checkoutId" TEXT;

CREATE TABLE "company_delivery_rate" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "cityId" TEXT NOT NULL,
    "baseCents" INTEGER NOT NULL,
    "ratePerKmCents" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "company_delivery_rate_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "checkout" (
    "id" TEXT NOT NULL,
    "reference" TEXT NOT NULL,
    "buyerId" TEXT NOT NULL,
    "fulfillmentType" "FulfillmentType" NOT NULL,
    "deliveryCityId" TEXT,
    "deliveryCity" TEXT,
    "deliveryAddress" TEXT,
    "contactPhone" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "checkout_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "company_delivery_rate_companyId_cityId_key" ON "company_delivery_rate"("companyId", "cityId");
CREATE INDEX "company_delivery_rate_cityId_idx" ON "company_delivery_rate"("cityId");
CREATE UNIQUE INDEX "checkout_reference_key" ON "checkout"("reference");
CREATE INDEX "checkout_buyerId_createdAt_idx" ON "checkout"("buyerId", "createdAt");
CREATE INDEX "order_checkoutId_idx" ON "order"("checkoutId");
CREATE INDEX "shop_handover_checkoutId_idx" ON "shop_handover"("checkoutId");

ALTER TABLE "company_delivery_rate" ADD CONSTRAINT "company_delivery_rate_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "courier_company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "company_delivery_rate" ADD CONSTRAINT "company_delivery_rate_cityId_fkey" FOREIGN KEY ("cityId") REFERENCES "geo_city"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "checkout" ADD CONSTRAINT "checkout_buyerId_fkey" FOREIGN KEY ("buyerId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "order" ADD CONSTRAINT "order_checkoutId_fkey" FOREIGN KEY ("checkoutId") REFERENCES "checkout"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "shop_handover" ADD CONSTRAINT "shop_handover_checkoutId_fkey" FOREIGN KEY ("checkoutId") REFERENCES "checkout"("id") ON DELETE SET NULL ON UPDATE CASCADE;
