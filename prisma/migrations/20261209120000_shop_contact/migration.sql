-- Contact public de la boutique (téléphone, e-mail). Additif uniquement.
-- AlterTable
ALTER TABLE "shop" ADD COLUMN     "contactEmail" TEXT,
ADD COLUMN     "contactPhone" TEXT;
