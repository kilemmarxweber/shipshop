import assert from "node:assert/strict";
import {
  PARCEL_CODE_ALPHABET,
  PARCEL_QR_PREFIX,
  newParcelCode,
  newParcelToken,
  parcelQrPayload,
  parseParcelScan,
} from "./parcel";

// Jeton : aléatoire, base64url, relu tel quel depuis le QR.
const token = newParcelToken();
assert.match(token, /^[A-Za-z0-9_-]{32}$/);
assert.notEqual(token, newParcelToken());
assert.deepEqual(parseParcelScan(parcelQrPayload(token)), { kind: "token", token });
assert.deepEqual(parseParcelScan(`  ${parcelQrPayload(token)}\n`), { kind: "token", token });
assert.equal(parcelQrPayload(token).startsWith(PARCEL_QR_PREFIX), true);

// Le QR ne contient aucune donnée lisible en dehors du préfixe et du jeton.
assert.equal(parcelQrPayload(token), `SHIPSHOP-PARCEL:${token}`);

// Jeton trop court, caractères interdits : refusés.
assert.equal(parseParcelScan(`${PARCEL_QR_PREFIX}abc`), null);
assert.equal(parseParcelScan(`${PARCEL_QR_PREFIX}${"a".repeat(30)}!`), null);

// Référence manuelle : format SS-XXXX-XXXX, sans caractères ambigus.
for (let i = 0; i < 200; i += 1) {
  const code = newParcelCode();
  assert.match(code, /^SS-[2-9A-HJ-KM-NP-Z]{4}-[2-9A-HJ-KM-NP-Z]{4}$/);
  for (const char of code.slice(3).replace("-", "")) {
    assert.ok(PARCEL_CODE_ALPHABET.includes(char), char);
  }
  assert.deepEqual(parseParcelScan(code), { kind: "code", code });
}
assert.equal(/[01OIL]/.test(PARCEL_CODE_ALPHABET), false);

// Saisie tolérante : minuscules, espaces, sans tirets, sans préfixe.
assert.deepEqual(parseParcelScan("ss-ab2c-d3ef"), { kind: "code", code: "SS-AB2C-D3EF" });
assert.deepEqual(parseParcelScan("SS AB2C D3EF"), { kind: "code", code: "SS-AB2C-D3EF" });
assert.deepEqual(parseParcelScan("ab2cd3ef"), { kind: "code", code: "SS-AB2C-D3EF" });
assert.deepEqual(parseParcelScan("SSAB2CD3EF"), { kind: "code", code: "SS-AB2C-D3EF" });
// Un code qui commence lui-même par « SS » reste lisible.
assert.deepEqual(parseParcelScan("SS-SSAB-CDEF"), { kind: "code", code: "SS-SSAB-CDEF" });

// Caractères ambigus ou longueur fausse : refusés.
assert.equal(parseParcelScan("SS-AB0C-D3EF"), null);
assert.equal(parseParcelScan("SS-ABIC-D3EF"), null);
assert.equal(parseParcelScan("SS-AB2C-D3E"), null);
assert.equal(parseParcelScan(""), null);
assert.equal(parseParcelScan("   "), null);
assert.equal(parseParcelScan("x".repeat(400)), null);
assert.equal(parseParcelScan("https://exemple.cd/colis/123"), null);

// QR de remise du client (JSON) : signalé pour un message clair.
assert.deepEqual(parseParcelScan('{"o":"abc","c":"123456"}'), { kind: "handover" });

console.log("parcel.test.ts ok");
