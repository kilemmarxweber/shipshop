-- Délai avant libération automatique après un changement de numéro ou d'e-mail.
ALTER TABLE "platform_fee_settings" ADD COLUMN "contactHoldHours" INTEGER NOT NULL DEFAULT 24;
