-- Envoi international : douane prévue sur un tarif, douane et autres frais
-- détaillés sur le devis. Colonnes ajoutées seulement, valeurs par défaut sûres.
ALTER TABLE "transport_rate" ADD COLUMN "customsCents" INTEGER;

ALTER TABLE "shipment_quote" ADD COLUMN "customsCents" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "feesCents" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "feesLabel" TEXT;
