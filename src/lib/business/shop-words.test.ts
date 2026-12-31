import assert from "node:assert/strict";
import { loadingMyShop, loadingShop, myShopsTitle, theShop, thisShop, trustWords } from "./shop-words";

const pharmacy = { id: "pharmacie", label: "Pharmacie" };
const restaurant = { id: "restaurant", label: "Restaurant" };
const grocery = { id: "epicerie", label: "Épicerie" };

assert.equal(loadingMyShop([pharmacy]), "Chargement de ma pharmacie…");
assert.equal(loadingMyShop([restaurant]), "Chargement de mon restaurant…");
// Féminin devant une voyelle : « mon », pas « ma ».
assert.equal(loadingMyShop([grocery]), "Chargement de mon épicerie…");
assert.equal(loadingShop(pharmacy), "Chargement de la pharmacie…");
assert.equal(loadingShop(restaurant), "Chargement du restaurant…");
assert.equal(loadingShop(grocery), "Chargement de l’épicerie…");
assert.equal(loadingShop({ id: "hypermarche" }), "Chargement de l’hypermarché…");

// Rien de connu : « Business », jamais « boutique ».
assert.equal(loadingMyShop(), "Chargement de mon Business…");
assert.equal(loadingMyShop([null]), "Chargement de mon Business…");
assert.equal(loadingShop(null), "Chargement du Business…");
// « boutique » reste le mot du type « Boutique générale ».
assert.equal(loadingMyShop([{ id: "boutique" }]), "Chargement de ma boutique…");

// Titres et phrases avec le type précis.
assert.equal(myShopsTitle([pharmacy]), "Ma pharmacie");
assert.equal(myShopsTitle([grocery]), "Mon épicerie");
assert.equal(myShopsTitle([restaurant, restaurant]), "Mes restaurants");
assert.equal(myShopsTitle([pharmacy, restaurant]), "Mes Business");
assert.equal(myShopsTitle(), "Mes Business");
assert.equal(myShopsTitle([null]), "Mon Business");
assert.equal(theShop(grocery), "l’épicerie");
assert.equal(theShop(null), "le Business");
assert.equal(thisShop(pharmacy), "cette pharmacie");
assert.equal(thisShop({ id: "hypermarche" }), "cet hypermarché");

// Plusieurs Business.
assert.equal(loadingMyShop([pharmacy, pharmacy]), "Chargement de mes pharmacies…");
assert.equal(loadingMyShop([pharmacy, restaurant]), "Chargement de mes Business…");
assert.equal(loadingMyShop([null, null]), "Chargement de mes Business…");

// Types ajoutés par l'équipe depuis l'admin.
const custom = (id: string, label: string) => loadingMyShop([{ id, label }]);
assert.equal(custom("salon-de-coiffure", "Salon de coiffure"), "Chargement de mon salon de coiffure…");
assert.equal(custom("fromagerie", "Fromagerie"), "Chargement de ma fromagerie…");
assert.equal(custom("epicerie-fine", "Épicerie fine"), "Chargement de mon épicerie fine…");
assert.equal(custom("cave", "Cave (vins)"), "Chargement de ma cave…");
// Genre inconnu : mieux vaut « Business » qu'un accord faux.
assert.equal(custom("optique", "Optique"), "Chargement de mon Business…");
assert.equal(custom("constructor", "Constructor"), "Chargement de mon Business…");

// Textes de confiance : le mot et l'accord suivent le type.
const pharma = trustWords({ id: "pharmacie" });
assert.equal(pharma.verified, "PHARMACIE VÉRIFIÉE");
assert.equal(pharma.verifiedBy, "PHARMACIE VÉRIFIÉE PAR KWETU SHOP");
assert.equal(pharma.unverified, "PHARMACIE NON VÉRIFIÉE");
assert.equal(pharma.thisVerified, "cette pharmacie vérifiée");
assert.equal(pharma.pronoun, "elle");
const resto = trustWords({ id: "restaurant" });
assert.equal(resto.onKwetu, "RESTAURANT SUR KWETU SHOP");
assert.equal(resto.unverifiedShort, "Restaurant non vérifié");
assert.equal(resto.pitch, "Découvre le restaurant, les prix et les nouveautés en vidéo.");
assert.ok(resto.unverifiedWarn.startsWith("Ce restaurant n’a pas encore été vérifié par"));
assert.equal(trustWords({ id: "hypermarche" }).thisVerified, "cet hypermarché vérifié");
assert.equal(trustWords({ id: "epicerie" }).thisVerified, "cette épicerie vérifiée");
assert.equal(trustWords(null).verifiedBy, "BUSINESS VÉRIFIÉ PAR KWETU SHOP");

// « Boutique générale » reste court : « boutique », pour tenir sur un téléphone.
assert.equal(trustWords({ id: "boutique", label: "Boutique générale" }).verified, "BOUTIQUE VÉRIFIÉE");
assert.equal(trustWords({ id: "boutique" }).thisVerified, "cette boutique vérifiée");
assert.equal(trustWords({ id: "autre" }).verified, "BUSINESS VÉRIFIÉ");
assert.equal(trustWords({ id: "pharmacie" }).named("Chez Mado"), "La pharmacie « Chez Mado » est vérifiée");
assert.equal(trustWords(null).named("Chez Mado"), "Le Business « Chez Mado » est vérifié");

console.log("shop-words : ok");
