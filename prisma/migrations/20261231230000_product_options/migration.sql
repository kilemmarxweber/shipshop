-- Options des articles (phase 5) : groupes d'options (accompagnements,
-- suppléments, cuisson…) avec un prix par option, choix obligatoires ou
-- limités. Les options choisies sont figées sur la commande, avec les
-- instructions du client. Aucune ligne existante n'est modifiée.

-- CreateTable
CREATE TABLE "product_option_group" (
    "id" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "required" BOOLEAN NOT NULL DEFAULT false,
    "minSelect" INTEGER NOT NULL DEFAULT 0,
    "maxSelect" INTEGER NOT NULL DEFAULT 1,
    "position" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "product_option_group_pkey" PRIMARY KEY ("id"),
    -- Bornes cohérentes ; un groupe obligatoire demande au moins un choix.
    CONSTRAINT "product_option_group_select_check" CHECK (
        "minSelect" >= 0 AND "maxSelect" >= 1 AND "minSelect" <= "maxSelect"
        AND (NOT "required" OR "minSelect" >= 1)
    )
);

-- CreateTable
CREATE TABLE "product_option" (
    "id" TEXT NOT NULL,
    "groupId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "priceCents" INTEGER NOT NULL DEFAULT 0,
    "isAvailable" BOOLEAN NOT NULL DEFAULT true,
    "position" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "product_option_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "product_option_price_check" CHECK ("priceCents" >= 0)
);

-- CreateIndex
CREATE INDEX "product_option_group_productId_position_idx" ON "product_option_group"("productId", "position");

-- CreateIndex
CREATE INDEX "product_option_groupId_position_idx" ON "product_option"("groupId", "position");

-- AddForeignKey
ALTER TABLE "product_option_group" ADD CONSTRAINT "product_option_group_productId_fkey" FOREIGN KEY ("productId") REFERENCES "product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_option" ADD CONSTRAINT "product_option_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "product_option_group"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AlterTable : options figées sur la commande (suppléments déjà compris dans productCents).
ALTER TABLE "order" ADD COLUMN "selectedOptions" JSONB,
ADD COLUMN "optionsCents" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "buyerNote" TEXT;

ALTER TABLE "order" ADD CONSTRAINT "order_options_cents_check" CHECK ("optionsCents" >= 0);

-- AlterTable : une ligne de panier par produit, variante et options.
ALTER TABLE "cart_item" ADD COLUMN "optionIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN "optionsKey" TEXT NOT NULL DEFAULT '',
ADD COLUMN "buyerNote" TEXT;

-- DropIndex
DROP INDEX "cart_item_userId_productId_variantKey_key";

-- CreateIndex
CREATE UNIQUE INDEX "cart_item_userId_productId_variantKey_optionsKey_key" ON "cart_item"("userId", "productId", "variantKey", "optionsKey");
