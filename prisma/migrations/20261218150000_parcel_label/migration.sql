-- ShipDelivery : étiquette colis (QR de retrait en boutique). Purement additif.
-- CreateTable
CREATE TABLE "parcel_label" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "readyAt" TIMESTAMP(3),
    "readyByUserId" TEXT NOT NULL,
    "scannedAt" TIMESTAMP(3),
    "scannedByCourierId" TEXT,
    "scanMethod" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "parcel_label_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "parcel_label_orderId_key" ON "parcel_label"("orderId");

-- CreateIndex
CREATE UNIQUE INDEX "parcel_label_token_key" ON "parcel_label"("token");

-- CreateIndex
CREATE UNIQUE INDEX "parcel_label_code_key" ON "parcel_label"("code");

-- AddForeignKey
ALTER TABLE "parcel_label" ADD CONSTRAINT "parcel_label_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "order"("id") ON DELETE CASCADE ON UPDATE CASCADE;
