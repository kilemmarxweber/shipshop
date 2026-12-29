import assert from "node:assert/strict";
import { coverageCities, coversCity, coversCommune, toggleCity, toggleCommune, withoutCity } from "./coverage";

const KIN = "Kinshasa";
const LUB = "Lubumbashi";

// Ville de l'adresse : communes sans parenthèses, texte libre gardé.
let text = toggleCommune("Gombe, livraison le soir", "Limete", KIN, true);
assert.equal(text, "Gombe, livraison le soir, Limete");
assert.equal(coversCommune(text, "La Gombe", KIN, true), true);
assert.equal(toggleCommune(text, "Gombe", KIN, true), "livraison le soir, Limete");

// Une autre ville, même d'un autre pays : son nom suit la commune.
text = toggleCommune("Gombe", "Kampemba", LUB, false);
assert.equal(text, "Gombe, Kampemba (Lubumbashi)");
assert.deepEqual(coverageCities(text), [LUB]);
assert.equal(coversCommune(text, "Kampemba", LUB, true), true, "reconnue si l'adresse passe dans cette ville");
assert.equal(coversCommune(text, "Gombe", LUB, false), false, "« Gombe » n'est pas prise pour une commune d'ailleurs");

// Ville entière, à la place de ses communes ; choisir une commune l'annule.
text = toggleCity(text, LUB, ["Kampemba", "Kenya"], false);
assert.equal(text, "Gombe, Lubumbashi (toute la ville)");
assert.equal(coversCity(text, LUB), true);
assert.deepEqual(coverageCities(text), [LUB]);
assert.equal(toggleCommune(text, "Kenya", LUB, false), "Gombe, Kenya (Lubumbashi)");
assert.equal(toggleCity(text, LUB, ["Kampemba"], false), "Gombe");
assert.equal(toggleCity("Gombe, Limete, Goma (toute la ville)", KIN, ["Gombe", "Limete"], true), "Goma (toute la ville), Kinshasa (toute la ville)");

// « Goma » est une ville et une commune : pas de confusion.
assert.equal(coversCity("Goma", "Goma"), false);
assert.equal(coversCommune("Goma (toute la ville)", "Goma", "Goma", true), false);

// Ville retirée : ses communes partent, le reste ne bouge pas.
assert.equal(withoutCity("Gombe, Kampemba (Lubumbashi), Kenya (Lubumbashi), Likasi", LUB), "Gombe, Likasi");
assert.deepEqual(coverageCities("Gombe, Likasi"), []);
console.log("coverage: OK");
