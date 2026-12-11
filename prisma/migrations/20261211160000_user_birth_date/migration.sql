-- Date de naissance et pays du compte. Additif uniquement : les comptes
-- existants restent valides (NULL) et la renseignent à la prochaine ouverture.
ALTER TABLE "user" ADD COLUMN IF NOT EXISTS "birthDate" DATE;
ALTER TABLE "user" ADD COLUMN IF NOT EXISTS "countryCode" TEXT;
