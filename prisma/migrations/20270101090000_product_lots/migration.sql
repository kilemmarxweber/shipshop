-- Lots et péremption (phase 6) : un article peut suivre son stock par lot
-- (numéro, date de péremption, quantité). Chaque vente prend le lot qui
-- expire en premier et le garde sur la commande ; un lot périmé sort de la
-- vente. Catégorie « Santé » (parapharmacie : les médicaments restent
-- refusés). Aucun article existant ne change : le suivi est désactivé.

-- AlterEnum
ALTER TYPE "StockMovementKind" ADD VALUE 'LOT_RECEIPT';
ALTER TYPE "StockMovementKind" ADD VALUE 'LOT_ADJUSTMENT';
ALTER TYPE "StockMovementKind" ADD VALUE 'LOT_SALE';
ALTER TYPE "StockMovementKind" ADD VALUE 'LOT_RETURN';
ALTER TYPE "StockMovementKind" ADD VALUE 'LOT_EXPIRED';

-- AlterTable
ALTER TABLE "product" ADD COLUMN "lotTracking" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "stock_movement" ADD COLUMN "lotId" TEXT;

-- Un lot rangé (stock déjà là) ou réduit au stock réel laisse une trace sans
-- changer le stock : seules ces lignes de lot gardent une quantité 0.
-- (Comparaison en texte : les nouvelles valeurs ne servent pas avant la fin.)
ALTER TABLE "stock_movement" DROP CONSTRAINT "stock_movement_qty_nonzero";
ALTER TABLE "stock_movement" ADD CONSTRAINT "stock_movement_qty_nonzero"
  CHECK ("quantity" <> 0 OR ("kind"::text IN ('LOT_RECEIPT', 'LOT_ADJUSTMENT') AND "lotId" IS NOT NULL));

-- CreateTable
CREATE TABLE "product_lot" (
    "id" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "shopId" TEXT NOT NULL,
    "variantKey" TEXT NOT NULL DEFAULT '',
    "optionColor" TEXT,
    "optionSize" TEXT,
    "lotNumber" TEXT NOT NULL,
    "expiresOn" DATE,
    "quantity" INTEGER NOT NULL,
    "initialQuantity" INTEGER NOT NULL,
    "expiredQuantity" INTEGER NOT NULL DEFAULT 0,
    "expiredAt" TIMESTAMP(3),
    "nearExpiryNotifiedAt" TIMESTAMP(3),
    "note" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "product_lot_pkey" PRIMARY KEY ("id"),
    -- Jamais de stock négatif dans un lot.
    CONSTRAINT "product_lot_quantity_check" CHECK (
        "quantity" >= 0 AND "initialQuantity" >= 0 AND "expiredQuantity" >= 0
    ),
    CONSTRAINT "product_lot_number_check" CHECK (length(btrim("lotNumber")) BETWEEN 1 AND 40)
);

-- CreateTable
CREATE TABLE "order_lot" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "lotId" TEXT,
    "lotNumber" TEXT NOT NULL,
    "expiresOn" DATE,
    "quantity" INTEGER NOT NULL,
    "returnedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "order_lot_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "order_lot_quantity_check" CHECK ("quantity" > 0)
);

-- CreateIndex
CREATE INDEX "stock_movement_lotId_idx" ON "stock_movement"("lotId");

-- CreateIndex
CREATE UNIQUE INDEX "product_lot_productId_variantKey_lotNumber_key" ON "product_lot"("productId", "variantKey", "lotNumber");

-- CreateIndex
CREATE INDEX "product_lot_productId_variantKey_expiresOn_idx" ON "product_lot"("productId", "variantKey", "expiresOn");

-- CreateIndex
CREATE INDEX "product_lot_shopId_expiresOn_idx" ON "product_lot"("shopId", "expiresOn");

-- CreateIndex
CREATE INDEX "product_lot_expiresOn_idx" ON "product_lot"("expiresOn");

-- CreateIndex
CREATE INDEX "order_lot_orderId_idx" ON "order_lot"("orderId");

-- CreateIndex
CREATE INDEX "order_lot_lotId_idx" ON "order_lot"("lotId");

-- AddForeignKey
ALTER TABLE "stock_movement" ADD CONSTRAINT "stock_movement_lotId_fkey" FOREIGN KEY ("lotId") REFERENCES "product_lot"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_lot" ADD CONSTRAINT "product_lot_productId_fkey" FOREIGN KEY ("productId") REFERENCES "product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_lot" ADD CONSTRAINT "product_lot_shopId_fkey" FOREIGN KEY ("shopId") REFERENCES "shop"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_lot" ADD CONSTRAINT "order_lot_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "order"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_lot" ADD CONSTRAINT "order_lot_lotId_fkey" FOREIGN KEY ("lotId") REFERENCES "product_lot"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Catégorie « Santé » : parapharmacie, sans médicaments.
INSERT INTO "category_attribute_schema" ("category", "version", "fields", "sizes", "colors") VALUES
('Santé', 1, '[{"key":"typeProduit","label":"Type de produit","type":"choice","required":true,"options":["Soin et cosmétique","Hygiène","Complément alimentaire","Bébé et maman","Premiers secours","Dispositif médical","Matériel médical","Bien-être"],"hint":"Les médicaments ne sont pas encore acceptés sur Kwetu Shop."},{"key":"marque","label":"Marque ou laboratoire","type":"text","placeholder":"Ex. Avène, Bioderma…"},{"key":"forme","label":"Forme","type":"choice","options":["Crème","Gel","Lotion","Huile","Spray","Shampooing","Savon","Comprimé","Gélule","Poudre","Sirop","Sachet","Patch","Pansement","Appareil"],"custom":true},{"key":"dosage","label":"Dosage ou concentration","type":"text","maxLength":40,"placeholder":"Ex. 500 mg, 2 %, SPF 50"},{"key":"contenance","label":"Contenance","type":"measure","units":["ml","L","g","unités"],"min":0.001,"max":100000},{"key":"conditionnement","label":"Conditionnement","type":"text","maxLength":60,"placeholder":"Ex. boîte de 30, flacon"},{"key":"public","label":"Pour qui","type":"multi","options":["Adulte","Enfant","Bébé","Femme enceinte"]},{"key":"conservation","label":"Conservation","type":"choice","options":["Température ambiante","Au frais (2 à 8 °C)","À l’abri de la lumière"]},{"key":"conseils","label":"Conseils d’utilisation","type":"textarea","maxLength":600}]'::jsonb, NULL, false)
ON CONFLICT ("category", "version") DO NOTHING;

-- Types de santé : la catégorie « Santé » proposée d'office ; la pharmacie
-- vend la parapharmacie tant que les médicaments ne sont pas autorisés.
UPDATE "business_type"
SET "description" = 'Parapharmacie et produits de santé autorisés',
    "defaultCategories" = ARRAY['Santé', 'Beauté', 'Savon', 'Lotion']::TEXT[]
WHERE "id" = 'pharmacie';

UPDATE "business_type"
SET "defaultCategories" = ARRAY['Santé', 'Beauté', 'Savon', 'Lotion']::TEXT[]
WHERE "id" = 'parapharmacie';

UPDATE "business_type"
SET "defaultCategories" = ARRAY['Santé']::TEXT[]
WHERE "id" IN ('materiel-medical', 'orthopedie', 'sante-autorisee') AND cardinality("defaultCategories") = 0;
