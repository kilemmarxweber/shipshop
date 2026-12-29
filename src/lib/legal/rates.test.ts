import assert from "node:assert/strict";
import { DEFAULT_FEE_SETTINGS } from "@/lib/platform-fee-math";
import { LEGAL_DOCS, LEGAL_SLUGS, type LegalDoc } from "./content";
import { hasRates, RATE_PASSAGES, withRates } from "./rates";

const lines = (doc: LegalDoc) => doc.sections.flatMap((section) => section.body);

// Taux d'origine : le texte publié, mot pour mot.
for (const slug of LEGAL_SLUGS) assert.equal(withRates(LEGAL_DOCS[slug], DEFAULT_FEE_SETTINGS), LEGAL_DOCS[slug]);

const changed = {
  ...DEFAULT_FEE_SETTINGS,
  depositFeeBps: 250,
  withdrawFeeBps: 300,
  transferExternalFeeBps: 700,
  transferInternalFeeBps: 100,
  saleFeeBpsDefault: 800,
  shippingFeeBps: 1200,
  updatedAt: new Date("2027-02-03T10:00:00Z"),
};
// Chaque passage est retrouvé : une phrase reformulée dans content.ts se voit ici.
for (const slug of LEGAL_SLUGS) {
  const before = lines(LEGAL_DOCS[slug]);
  const after = lines(withRates(LEGAL_DOCS[slug], changed));
  const edited = after.filter((line, index) => line !== before[index]);
  assert.equal(edited.length, RATE_PASSAGES[slug]?.length ?? 0, `${slug} : ${edited.join("\n")}`);
}

const cgu = withRates(LEGAL_DOCS.cgu, changed);
const text = lines(cgu).join("\n").replace(/\u00a0/g, " ");
for (const expected of [
  "Le taux de base est de 8 % ;",
  "| Jusqu’à 500 $ | 8 %",
  "| De 500 à 2 500 $ | 7,2 %",
  "| De 2 500 à 10 000 $ | 6,4 %",
  "| Plus de 10 000 $ | 5,6 %",
  "| Dépôt par Mobile Money | 2,5 % (frais",
  "| Retrait des Recharges ou des gains de livraison | 3 %",
  "| Envoi vers un autre compte Kwetu Shop | 1 %",
  "| Envoi hors Kwetu Shop | 7 %",
  "Kwetu Shop retient 12 % des frais de livraison",
]) assert.ok(text.includes(expected), expected);
// Date affichée : celle du changement ; version inchangée (rien à accepter de nouveau).
assert.equal(cgu.updatedAt, "2027-02-03");
assert.equal(cgu.version, LEGAL_DOCS.cgu.version);
assert.ok(!hasRates("confidentialite"));
console.log("legal/rates: ok");
