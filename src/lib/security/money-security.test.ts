import { strict as assert } from "node:assert";
import {
  CinetPayApiError,
  CinetPayPayoutUnknownError,
  createCinetPayTransfer,
  isDefiniteTransferRejection,
} from "@/lib/payments/cinetpay";
import { assertPaymentRail, simulatedPaymentsAllowed } from "@/lib/payments/rail-guard";
import { changesContact, needsContactProof } from "@/lib/security/contact-rules";

// Mode simulé : jamais en production sans le demander.
assert.equal(simulatedPaymentsAllowed({}), true);
assert.equal(simulatedPaymentsAllowed({ NODE_ENV: "production" }), false);
assert.equal(simulatedPaymentsAllowed({ NODE_ENV: "production", ALLOW_SIMULATED_PAYMENTS: "1" }), true);

// Coordonnées.
const account = { email: "a@exemple.cd", phone: "+243812345678" };
assert.equal(changesContact(account, {}), false);
assert.equal(changesContact(account, { email: "A@exemple.cd", phone: "0812345678" }), false);
assert.equal(needsContactProof(account, { phone: "+243899999999" }), true);
assert.equal(needsContactProof(account, { email: "voleur@exemple.cd" }), true);
assert.equal(needsContactProof(account, { phone: null }), true);
assert.equal(
  needsContactProof({ email: "x@tiktok.placeholder.invalid", phone: null }, { phone: "+243812345678" }),
  false,
);

// Retrait : rembourser seulement sur un « non » certain.
assert.equal(isDefiniteTransferRejection(new CinetPayApiError("2010", "refus")), true);
assert.equal(isDefiniteTransferRejection(new CinetPayApiError("400", "refus", 400)), true);
assert.equal(isDefiniteTransferRejection(new CinetPayApiError("502", "panne", 502)), false);
assert.equal(isDefiniteTransferRejection(new CinetPayApiError("429", "trop", 429)), false);
assert.equal(isDefiniteTransferRejection(new CinetPayApiError("1200", "déjà enregistrée")), false);
assert.equal(isDefiniteTransferRejection(new TypeError("fetch failed")), false);

async function main() {
  const env = process.env as Record<string, string | undefined>;
  env.CINETPAY_API_KEY = "";
  env.CINETPAY_API_PASSWORD = "";
  env.CINETPAY_SECRET_KEY = "";
  env.NODE_ENV = "production";
  env.ALLOW_SIMULATED_PAYMENTS = "";
  assert.throws(() => assertPaymentRail(), /indisponibles/);

  env.CINETPAY_API_KEY = "sk_test_x";
  env.CINETPAY_API_PASSWORD = "x";
  assert.doesNotThrow(() => assertPaymentRail());

  const send = () =>
    createCinetPayTransfer({
      transactionId: "w1",
      amountCents: 1000,
      currency: "USD",
      phone: "+243812345678",
      provider: "MPESA",
      description: "test",
      notifyUrl: "https://exemple.cd/notify",
    });
  const login = () => Response.json({ code: 200, access_token: "t" });
  let transfer: () => Response = () => {
    throw new TypeError("fetch failed");
  };
  let loginFails = false;
  globalThis.fetch = (async (url: string) => {
    if (String(url).includes("/oauth/login")) {
      if (loginFails) throw new TypeError("fetch failed");
      return login();
    }
    return transfer();
  }) as typeof fetch;

  await assert.rejects(send(), CinetPayPayoutUnknownError, "coupure pendant l'envoi");
  transfer = () => new Response("", { status: 502 });
  await assert.rejects(send(), CinetPayPayoutUnknownError, "panne CinetPay");
  transfer = () => Response.json({ code: 2010, description: "Solde insuffisant" });
  await assert.rejects(send(), CinetPayApiError, "refus clair");
  transfer = () => Response.json({ code: 200, status: "PENDING" });
  assert.equal((await send()).status, "PENDING");

  // Connexion impossible avant tout envoi : remboursable.
  env.CINETPAY_COUNTRY = "CG";
  loginFails = true;
  await assert.rejects(send(), (error: unknown) => !(error instanceof CinetPayPayoutUnknownError));
  console.log("money-security: ok");
}

void main();
