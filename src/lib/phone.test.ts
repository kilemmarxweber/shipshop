import { strict as assert } from "node:assert";
import {
  COUNTRY_DIALS,
  isTemporaryPhone,
  normalizeAccountPhone,
  reachablePhone,
  splitPhone,
} from "./phone";
import { generateTemporaryPhone, pickTemporaryPhone } from "./temp-phone";

// Même compte, quelle que soit la façon d'écrire le numéro.
for (const raw of [
  "+243812345678",
  "243812345678",
  "0812345678",
  "812345678",
  "+2430812345678",
  "00243812345678",
  "+243 81 234 56 78",
]) {
  assert.equal(normalizeAccountPhone(raw), "+243812345678", raw);
}

// Pays où le 0 initial fait partie du numéro.
assert.equal(normalizeAccountPhone("+2250712345678"), "+2250712345678");
assert.equal(normalizeAccountPhone("+242066123456"), "+242066123456");
assert.equal(splitPhone("+2250712345678").national, "0712345678");
assert.equal(normalizeAccountPhone("+225712345678"), null);

// Ailleurs le 0 reste un préfixe national.
assert.equal(normalizeAccountPhone("+330612345678"), "+33612345678");
assert.equal(normalizeAccountPhone("+24308123456"), null);

// Sans indicatif saisi : celui du pays du compte, pas toujours +243.
assert.equal(normalizeAccountPhone("0612345678", "FR"), "+33612345678");
assert.equal(normalizeAccountPhone("612345678", "CM"), "+237612345678");
assert.equal(normalizeAccountPhone("0712345678", "CI"), "+2250712345678");
assert.equal(normalizeAccountPhone("0812345678", "CD"), "+243812345678");
assert.equal(normalizeAccountPhone("+33612345678", "CD"), "+33612345678");
assert.equal(normalizeAccountPhone("06123", "FR"), null);

// Numéro provisoire : bon indicatif, jamais utilisable pour se connecter.
for (const country of COUNTRY_DIALS) {
  for (let i = 0; i < 20; i += 1) {
    const phone = generateTemporaryPhone(country.iso);
    assert.ok(phone.startsWith(`${country.dial}00`), `${country.iso} ${phone}`);
    assert.ok(phone.length <= 16, `${country.iso} ${phone}`);
    assert.ok(isTemporaryPhone(phone), `${country.iso} ${phone}`);
    assert.equal(normalizeAccountPhone(phone), null, `${country.iso} ${phone}`);
    assert.equal(normalizeAccountPhone(`00${phone.slice(1)}`), null, phone);
    assert.notEqual(normalizeAccountPhone(phone.slice(1)), phone, "sans +");
    assert.equal(reachablePhone(phone), null);
  }
}
assert.ok(generateTemporaryPhone("??").startsWith("+24300"), "repli RDC");
assert.ok(generateTemporaryPhone(null).startsWith("+24300"), "repli RDC");

// Un vrai numéro n'est jamais pris pour un provisoire.
for (const raw of ["810012345", "840012345", "970012345", "0820012345"]) {
  assert.equal(isTemporaryPhone(raw), false, raw);
  assert.equal(
    normalizeAccountPhone(raw),
    `+243${raw.replace(/^0/, "")}`,
    raw,
  );
}
for (const phone of ["+243812345678", "+2250712345678", "+242066123456", "+33612345678"]) {
  assert.equal(isTemporaryPhone(phone), false, phone);
  assert.equal(reachablePhone(phone), phone);
}
assert.equal(reachablePhone(null), null);
assert.equal(reachablePhone("  "), null);

async function main() {
  let calls = 0;
  const picked = await pickTemporaryPhone("CD", async () => (calls += 1) < 3);
  assert.equal(calls, 3, "retire tant que le numéro est pris");
  assert.ok(isTemporaryPhone(picked));
  assert.equal(await pickTemporaryPhone("CD", async () => true), null);
  console.log("phone.test.ts OK");
}

void main();
