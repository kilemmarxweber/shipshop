/**
 * Sans clés CinetPay, les dépôts et retraits sont simulés : un dépôt confirmé
 * par l'utilisateur crédite alors de l'argent qui n'existe pas. Ce mode est
 * réservé au développement ; en production il faut le demander explicitement
 * (`ALLOW_SIMULATED_PAYMENTS=1`, serveur de démonstration).
 */
import { isCinetPayConfigured } from "@/lib/payments/cinetpay";

export class PaymentRailUnavailableError extends Error {
  constructor() {
    super("Paiements Mobile Money momentanément indisponibles");
    this.name = "PaymentRailUnavailableError";
  }
}

export function simulatedPaymentsAllowed(env: Record<string, string | undefined> = process.env) {
  return env.NODE_ENV !== "production" || env.ALLOW_SIMULATED_PAYMENTS === "1";
}

export function assertPaymentRail() {
  if (!isCinetPayConfigured() && !simulatedPaymentsAllowed()) {
    throw new PaymentRailUnavailableError();
  }
}
