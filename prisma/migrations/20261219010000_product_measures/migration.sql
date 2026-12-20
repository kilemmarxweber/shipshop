-- Poids et dimensions d'un article, facultatifs (NULL = non renseigné).
ALTER TABLE "product"
  ADD COLUMN "weightGrams" INTEGER,
  ADD COLUMN "lengthCm" INTEGER,
  ADD COLUMN "widthCm" INTEGER,
  ADD COLUMN "heightCm" INTEGER;
