-- Ajout seulement : plusieurs articles dans un même colis.
ALTER TABLE "parcel_label" ADD COLUMN "groupId" TEXT;
CREATE INDEX "parcel_label_groupId_idx" ON "parcel_label"("groupId");
