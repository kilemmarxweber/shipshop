-- CGU acceptées à l'inscription : date et version lue. Additif uniquement :
-- les comptes existants restent valides (NULL).
ALTER TABLE "user" ADD COLUMN IF NOT EXISTS "termsAcceptedAt" TIMESTAMP(3);
ALTER TABLE "user" ADD COLUMN IF NOT EXISTS "termsVersion" TEXT;
