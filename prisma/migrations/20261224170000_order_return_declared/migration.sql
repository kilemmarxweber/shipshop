-- Le livreur annonce un retour ; seule la boutique le confirme.
ALTER TABLE "order" ADD COLUMN "returnDeclaredAt" TIMESTAMP(3);
