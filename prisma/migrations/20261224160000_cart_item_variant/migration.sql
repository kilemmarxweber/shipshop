-- La couleur et la taille choisies suivent l'article dans le panier :
-- une ligne par produit ET par variante. Rien n'est supprimé.
ALTER TABLE "cart_item" ADD COLUMN "optionColor" TEXT;
ALTER TABLE "cart_item" ADD COLUMN "optionSize" TEXT;
ALTER TABLE "cart_item" ADD COLUMN "variantKey" TEXT NOT NULL DEFAULT '';

DROP INDEX "cart_item_userId_productId_key";
CREATE UNIQUE INDEX "cart_item_userId_productId_variantKey_key" ON "cart_item"("userId", "productId", "variantKey");
