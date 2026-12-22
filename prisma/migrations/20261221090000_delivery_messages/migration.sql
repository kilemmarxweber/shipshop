-- Discussion d'une livraison entre l'acheteur et le livreur de la course ;
-- la société du livreur la lit. Nouvelle table seulement.
CREATE TABLE "delivery_message" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "senderId" TEXT NOT NULL,
    "fromRole" TEXT NOT NULL,
    "courierId" TEXT,
    "body" TEXT NOT NULL,
    "readAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "delivery_message_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "delivery_message_orderId_createdAt_idx" ON "delivery_message"("orderId", "createdAt");
CREATE INDEX "delivery_message_courierId_createdAt_idx" ON "delivery_message"("courierId", "createdAt");
ALTER TABLE "delivery_message" ADD CONSTRAINT "delivery_message_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "order"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "delivery_message" ADD CONSTRAINT "delivery_message_senderId_fkey" FOREIGN KEY ("senderId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "delivery_message" ADD CONSTRAINT "delivery_message_courierId_fkey" FOREIGN KEY ("courierId") REFERENCES "courier"("id") ON DELETE SET NULL ON UPDATE CASCADE;
