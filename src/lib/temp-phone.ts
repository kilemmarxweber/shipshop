import { randomInt } from "node:crypto";
import {
  countryByIso,
  DEFAULT_ISO,
  TEMP_PHONE_PREFIX,
  type CountryDial,
} from "@/lib/phone";

/** Au moins 6 chiffres tirés au hasard, même pour un pays à numéros courts. */
const MIN_RANDOM_DIGITS = 6;

/**
 * Numéro WhatsApp provisoire d'un compte créé par e-mail : indicatif du pays
 * + « 00 » + hasard. Aucun numéro réel ne commence par « 00 » après
 * l'indicatif : il n'appartient donc à personne, n'empêche pas une vraie
 * inscription et `normalizeAccountPhone` le refuse (jamais de connexion avec).
 */
export function generateTemporaryPhone(iso?: string | null) {
  const country = (countryByIso(iso) ?? countryByIso(DEFAULT_ISO)) as CountryDial;
  const length = Math.max(
    country.min - TEMP_PHONE_PREFIX.length,
    MIN_RANDOM_DIGITS,
  );
  let digits = "";
  for (let i = 0; i < length; i += 1) digits += String(randomInt(10));
  return `${country.dial}${TEMP_PHONE_PREFIX}${digits}`;
}

/** Tire un numéro provisoire libre (`isTaken` interroge la base). */
export async function pickTemporaryPhone(
  iso: string | null | undefined,
  isTaken: (phone: string) => Promise<boolean>,
) {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const phone = generateTemporaryPhone(iso);
    if (!(await isTaken(phone))) return phone;
  }
  // Le numéro est facultatif en base : mieux vaut un compte sans numéro
  // provisoire qu'une inscription refusée.
  return null;
}
