-- Moto parmi les moyens de transport entre villes.
ALTER TYPE "TransportMode" ADD VALUE IF NOT EXISTS 'MOTO' BEFORE 'PLANE';

-- Point de retrait : adresse détaillée. Les partenaires existants gardent leur adresse libre.
ALTER TABLE "destination_partner"
  ADD COLUMN "commune" TEXT,
  ADD COLUMN "quartier" TEXT,
  ADD COLUMN "avenue" TEXT,
  ADD COLUMN "parcelle" TEXT;
