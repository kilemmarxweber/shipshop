import { strict as assert } from "node:assert";
import {
  accountCountry,
  accountMinAge,
  ageFrom,
  ageProfile,
  ageRange,
  knownCountryIso,
  parseBirthDate,
  phoneCountryIso,
  sellerMinAge,
  sellerRefused,
} from "./age";

const now = new Date("2026-12-11T10:00:00Z");
const born = (iso: string) => parseBirthDate(iso, now)!;

// L'âge change le jour de l'anniversaire, pas avant.
assert.equal(ageFrom(born("2008-12-11"), now), 18);
assert.equal(ageFrom(born("2008-12-12"), now), 17);
// Né un 29 février : 18 ans le 1er mars d'une année non bissextile.
const leap = born("2008-02-29");
assert.equal(ageFrom(leap, new Date("2026-02-28T12:00:00Z")), 17);
assert.equal(ageFrom(leap, new Date("2026-03-01T00:00:00Z")), 18);

// Dates impossibles, futures ou mal écrites.
for (const raw of ["2026-02-30", "2027-01-01", "1890-01-01", "11/12/2000", "2000-1-1", "", null, 20000101]) {
  assert.equal(parseBirthDate(raw, now), null, String(raw));
}

// Acheter : 13 ans, plus selon le pays ; Royaume-Uni 13 ans.
assert.equal(accountMinAge("CD"), 13);
assert.equal(accountMinAge("GB"), 13);
assert.equal(accountMinAge("FR"), 15);
assert.equal(accountMinAge("DE"), 16);
assert.equal(accountMinAge(null, undefined), 13);

// Vendre : majorité du pays, jamais moins de 18 ans.
assert.equal(sellerMinAge("CD"), 18);
assert.equal(sellerMinAge("GB"), 18);
assert.equal(sellerMinAge("CI"), 18);
assert.equal(sellerMinAge("CM"), 21);
assert.equal(sellerMinAge("CD", "CM"), 21, "le plus strict l'emporte");
assert.equal(sellerMinAge(), 18);

assert.equal(phoneCountryIso("+237612345678"), "CM");
assert.equal(phoneCountryIso("+243001234567"), "CD", "numéro provisoire");
assert.equal(phoneCountryIso("0812345678"), null);
assert.equal(accountCountry("FR", "+243812345678"), "CD", "le numéro l'emporte");
assert.equal(accountCountry("CA", "+14165550123"), "CA", "indicatif partagé");
assert.equal(accountCountry("FR", "+33001234567"), "FR", "numéro provisoire");
assert.equal(accountCountry(null, "+237001234567"), "CM");
assert.equal(accountCountry("XX", null), null);
assert.equal(knownCountryIso("cd"), "CD");
assert.equal(knownCountryIso("ZZ"), null);

assert.equal(ageRange(12), "moins de 13");
assert.equal(ageRange(17), "13-17");
assert.equal(ageRange(18), "18-24");
assert.equal(ageRange(80), "55 et plus");

const status = (birth: string | null, countryCode: string | null, phone: string | null) =>
  ageProfile({ birthDate: birth ? born(birth) : null, countryCode, phone }, now).sellerStatus;
assert.equal(status(null, "CD", null), "BIRTHDATE_REQUIRED");
assert.equal(status("2010-01-01", "CD", "+243812345678"), "SELLER_UNDERAGE");
assert.equal(status("2006-01-01", "CD", "+243812345678"), "OK");
assert.equal(status("2006-01-01", "CD", "+237612345678"), "SELLER_UNDERAGE", "20 ans, numéro camerounais");

// Transition : une date manquante ne bloque qu'à l'échéance, un mineur toujours.
const before = new Date("2026-12-12T00:00:00Z");
const after = new Date("2027-01-11T00:00:00Z");
assert.equal(sellerRefused("OK", after), false);
assert.equal(sellerRefused("BIRTHDATE_REQUIRED", before), false);
assert.equal(sellerRefused("BIRTHDATE_REQUIRED", after), true);
assert.equal(sellerRefused("SELLER_UNDERAGE", before), true);

console.log("age.test.ts OK");
