import {
  countryByDial,
  countryByIso,
  isTemporaryPhone,
  splitPhone,
} from "@/lib/phone";

/**
 * Règles d'âge Kwetu Shop (utilisables côté serveur et navigateur).
 *
 * - Acheter : âge minimum pour ouvrir seul un compte en ligne (13 ans, plus
 *   dans certains pays d'Europe). Un mineur peut donc acheter.
 * - Vendre : majorité légale du pays, jamais moins de 18 ans.
 *
 * On enregistre la date de naissance, jamais un âge ou une tranche (ils
 * deviendraient faux) : les deux se calculent ici.
 *
 * Sources relevées en décembre 2026, à faire valider par un juriste avant
 * d'ouvrir un nouveau pays :
 * - majorité : https://en.wikipedia.org/wiki/Age_of_majority
 *   (Côte d'Ivoire corrigée : 18 ans depuis la loi n° 2019-572) ;
 * - compte en ligne : RGPD art. 8, https://euconsent.eu/digital-age-of-consent-under-the-gdpr/
 *   et ICO pour le Royaume-Uni (13 ans).
 */
export const DEFAULT_ACCOUNT_AGE = 13;
export const DEFAULT_SELLER_AGE = 18;

const ACCOUNT_AGE: Record<string, number> = {
  AT: 14, BG: 14, CY: 14, ES: 14, IT: 14, LT: 14, SM: 14, VA: 14,
  CZ: 15, GR: 15,
  // France et départements / territoires français.
  FR: 15, RE: 15, GP: 15, MQ: 15, GF: 15, YT: 15, BL: 15, MF: 15,
  DE: 16, HR: 16, HU: 16, IE: 16, LI: 16, LU: 16, NL: 16, PL: 16, RO: 16,
  SI: 16, SK: 16,
};

/**
 * Pays où la majorité dépasse 18 ans. Canada et États-Unis : 18 ans, la
 * province / l'État (19 à 21 ans dans quelques-uns) n'est pas connu.
 */
const SELLER_AGE: Record<string, number> = {
  DZ: 19, KR: 19,
  NZ: 20, TH: 20,
  CM: 21, EG: 21, GA: 21, GD: 21, HN: 21, KW: 21, LS: 21, MG: 21, MZ: 21,
  NE: 21, NI: 21, PR: 21, SG: 21, SZ: 21, TD: 21, WS: 21, ZM: 21,
};

export const AGE_RANGES = [
  { min: 0, label: "moins de 13" },
  { min: 13, label: "13-17" },
  { min: 18, label: "18-24" },
  { min: 25, label: "25-34" },
  { min: 35, label: "35-44" },
  { min: 45, label: "45-54" },
  { min: 55, label: "55 et plus" },
] as const;

type Iso = string | null | undefined;

/** Le pays le plus strict l'emporte quand pays déclaré et indicatif diffèrent. */
function strictest(table: Record<string, number>, base: number, isos: Iso[]) {
  return isos.reduce<number>(
    (max, iso) => Math.max(max, (iso && table[iso.toUpperCase()]) || base),
    base,
  );
}

export function accountMinAge(...isos: Iso[]) {
  return strictest(ACCOUNT_AGE, DEFAULT_ACCOUNT_AGE, isos);
}

export function sellerMinAge(...isos: Iso[]) {
  return strictest(SELLER_AGE, DEFAULT_SELLER_AGE, isos);
}

/** Pays d'un numéro international (un numéro provisoire garde son indicatif). */
export function phoneCountryIso(phone: string | null | undefined) {
  const value = phone?.trim();
  if (!value?.startsWith("+")) return null;
  return countryByDial(splitPhone(value).dial).iso;
}

/**
 * Pays du compte : celui du vrai numéro. Le pays envoyé par l'appareil ne sert
 * que sans vrai numéro, ou pour départager un indicatif partagé (+1, +7…).
 */
export function accountCountry(sent: unknown, phone: string | null | undefined) {
  const iso = knownCountryIso(sent);
  const phoneIso = isTemporaryPhone(phone) ? null : phoneCountryIso(phone);
  if (!phoneIso) return iso ?? phoneCountryIso(phone);
  const sameDial =
    iso && countryByIso(iso)?.dial === countryByIso(phoneIso)?.dial;
  return sameDial ? iso : phoneIso;
}

/** « 1999-04-02 » → date (minuit UTC). Null si la date n'existe pas. */
export function parseBirthDate(raw: unknown, now = new Date()): Date | null {
  if (typeof raw !== "string") return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw.trim());
  if (!match) return null;
  const [year, month, day] = match.slice(1).map(Number) as [
    number,
    number,
    number,
  ];
  const date = new Date(Date.UTC(year, month - 1, day));
  const exists =
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day;
  if (!exists || date.getTime() > now.getTime()) return null;
  return ageFrom(date, now) <= 120 ? date : null;
}

export function birthDateText(date: Date) {
  return date.toISOString().slice(0, 10);
}

/** Âge révolu : compte à partir du jour de l'anniversaire. */
export function ageFrom(birthDate: Date, now = new Date()) {
  const years = now.getUTCFullYear() - birthDate.getUTCFullYear();
  const before =
    now.getUTCMonth() < birthDate.getUTCMonth() ||
    (now.getUTCMonth() === birthDate.getUTCMonth() &&
      now.getUTCDate() < birthDate.getUTCDate());
  return before ? years - 1 : years;
}

export function ageRange(age: number) {
  return [...AGE_RANGES].reverse().find((row) => age >= row.min)!.label;
}

type AgeSubject = {
  birthDate: Date | null;
  countryCode: string | null;
  phone: string | null;
};

export type SellerAgeStatus = "OK" | "BIRTHDATE_REQUIRED" | "SELLER_UNDERAGE";

/**
 * Les apps installées avant cette règle ne savent pas demander la date de
 * naissance. Jusqu'à cette date, son absence seule ne bloque pas un vendeur ;
 * un âge connu et insuffisant est refusé tout de suite, et l'approbation du
 * dossier KYC exige toujours la date.
 */
export const SELLER_BIRTHDATE_DEADLINE = new Date("2027-01-11T00:00:00Z");

export function sellerRefused(status: SellerAgeStatus, now = new Date()) {
  if (status === "OK") return false;
  return status === "SELLER_UNDERAGE" || now >= SELLER_BIRTHDATE_DEADLINE;
}

/** Situation d'âge d'un compte, pour les contrôles et l'affichage. */
export function ageProfile(user: AgeSubject, now = new Date()) {
  const minAge = sellerMinAge(user.countryCode, phoneCountryIso(user.phone));
  const age = user.birthDate ? ageFrom(user.birthDate, now) : null;
  const sellerStatus: SellerAgeStatus =
    age === null
      ? "BIRTHDATE_REQUIRED"
      : age < minAge
        ? "SELLER_UNDERAGE"
        : "OK";
  return {
    age,
    ageRange: age === null ? null : ageRange(age),
    birthDate: user.birthDate ? birthDateText(user.birthDate) : null,
    sellerMinAge: minAge,
    sellerStatus,
  };
}

/** Code ISO connu, en majuscules, sinon null. */
export function knownCountryIso(raw: unknown) {
  return typeof raw === "string" ? (countryByIso(raw.trim())?.iso ?? null) : null;
}
