-- Variantes d'un article : prix, stock et référence par couleur × taille.
-- Un article sans variante fonctionne exactement comme avant.

CREATE TABLE "product_variant" (
    "id" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "optionColor" TEXT,
    "optionSize" TEXT,
    "variantKey" TEXT NOT NULL,
    "priceCents" INTEGER NOT NULL,
    "quantity" INTEGER NOT NULL DEFAULT 0,
    "sku" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "product_variant_pkey" PRIMARY KEY ("id"),
    -- Jamais de stock négatif, même en cas de course entre deux achats.
    CONSTRAINT "product_variant_quantity_check" CHECK ("quantity" >= 0),
    CONSTRAINT "product_variant_price_check" CHECK ("priceCents" >= 100),
    CONSTRAINT "product_variant_key_check" CHECK ("variantKey" <> '')
);

CREATE UNIQUE INDEX "product_variant_productId_variantKey_key" ON "product_variant"("productId", "variantKey");

ALTER TABLE "product_variant" ADD CONSTRAINT "product_variant_productId_fkey" FOREIGN KEY ("productId") REFERENCES "product"("id") ON DELETE CASCADE ON UPDATE CASCADE;
