/**
 * Séparation de « Mode » — tests purs.
 *   node --import tsx src/lib/categories.test.ts
 */
import assert from "node:assert/strict";
import { CATEGORIES, CATEGORY_GROUPS, categoryFamily, categoryFilter, FASHION, splitFashion, storedCategory } from "./categories";

const cases: [string, string][] = [
  ["Escarpins à nœud bout pointu", "Chaussures"],
  ["BASKETS Nike taille 42", "Chaussures"],
  ["Sandales dame", "Chaussures"],
  ["Sac à main en cuir marron", "Sacs & bijoux"],
  ["Montre homme", "Sacs & bijoux"],
  ["Bijoux dorés", "Sacs & bijoux"],
  ["Parfum Dior 100 ml", "Parfum"],
  ["Pommade éclaircissante", "Beauté"],
  ["Savon noir", "Savon"],
  ["Lotion corporelle", "Lotion"],
  // Le premier mot reconnu décide.
  ["Robe portefeuille ceinturée", "Vêtements"],
  ["T-shirt col bijou", "Vêtements"],
  ["Ensemble robe et sac", "Vêtements"],
  ["Robes d’été", "Vêtements"],
  ["Article sans mot connu", "Vêtements"],
];
for (const [title, wanted] of cases) assert.equal(splitFashion(title), wanted, title);

const ids: string[] = CATEGORIES.map((c) => c.id);
assert.ok(!ids.includes("Mode"), "« Mode » n’est plus proposée");
for (const id of FASHION) assert.ok(ids.includes(id), id);
for (const [, wanted] of cases) assert.ok(ids.includes(wanted), wanted);

// Un ancien APK envoie « Mode » : enregistrée d'après le titre, le reste est gardé.
assert.equal(storedCategory("Mode", "Sac cabas"), "Sacs & bijoux");
assert.equal(storedCategory("Tech", "Sac pour PC"), "Tech");

// Les anciens articles « Mode » restent trouvés.
assert.deepEqual(categoryFilter("Mode"), ["Mode", ...FASHION]);
assert.ok(categoryFilter("Vêtements").includes("Mode"));
assert.deepEqual(categoryFilter("Chaussures"), ["Chaussures"]);
// Chaque catégorie est rangée dans une famille, une seule fois.
assert.deepEqual(
  CATEGORY_GROUPS.flatMap((group) => group.items).sort(),
  CATEGORIES.map((item) => item.id).sort(),
);

assert.equal(categoryFamily("Chaussures"), "Mode");
assert.equal(categoryFamily("Savon"), "Beauté");
assert.deepEqual(categoryFilter("Beauté"), ["Beauté", "Parfum", "Savon", "Lotion"]);
assert.equal(categoryFamily("Tech"), "Tech");
// Santé : catégorie à part (parapharmacie), pas mêlée à « Beauté & soins ».
assert.equal(categoryFamily("Santé"), "Santé");
assert.deepEqual(categoryFilter("Santé"), ["Santé"]);
assert.equal(categoryFamily(null), "");
console.log("ok - catégories");
