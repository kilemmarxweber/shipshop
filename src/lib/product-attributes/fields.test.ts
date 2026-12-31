import assert from "node:assert/strict";
import {
  attributeFieldsSchema,
  attributeLines,
  attributesErrorMessage,
  attributeText,
  categorySchemaInput,
  cleanAttributeValue,
  readAttributeValues,
  readCategorySchema,
  validateAttributes,
  type AttributeField,
} from "./fields";

const phone: AttributeField[] = [
  { key: "marque", label: "Marque", type: "text" },
  { key: "etat", label: "État", type: "choice", options: ["Neuf", "Occasion"], required: true },
  { key: "ram", label: "RAM", type: "choice", options: ["4 Go", "8 Go"], custom: true },
  { key: "accessoires", label: "Accessoires", type: "multi", options: ["Chargeur", "Câble"], maxItems: 2 },
  { key: "annee", label: "Année", type: "number", min: 1950, max: 2100 },
  { key: "kilometrage", label: "Kilométrage", type: "number", unit: "km", min: 0 },
  { key: "contenance", label: "Contenance", type: "measure", units: ["ml", "L"] },
  { key: "bio", label: "Bio", type: "toggle" },
  { key: "expiration", label: "Date d'expiration", type: "date" },
  { key: "ingredients", label: "Ingrédients", type: "textarea", maxLength: 20 },
];

// Valeurs propres : orthographe des options, nombres et unités normalisés.
{
  const { values, errors } = validateAttributes(phone, {
    marque: "  Samsung   Galaxy ",
    etat: "neuf",
    ram: "12 Go",
    accessoires: ["chargeur", "Chargeur", "Câble"],
    annee: "2024",
    kilometrage: "12 500,5",
    contenance: { amount: "50", unit: "ML" },
    bio: true,
    expiration: "2027-02-28",
    ingredients: "Eau\n\n\n\nsel",
    inconnu: "ignoré",
  });
  assert.deepEqual(errors, {});
  assert.deepEqual(values, {
    marque: "Samsung Galaxy",
    etat: "Neuf",
    ram: "12 Go",
    accessoires: ["Chargeur", "Câble"],
    annee: 2024,
    kilometrage: 12500.5,
    contenance: { amount: 50, unit: "ml" },
    bio: true,
    expiration: "2027-02-28",
    ingredients: "Eau\n\nsel",
  });
}

// Obligatoire vide, choix fermé inconnu, bornes, unité, date, longueur.
{
  const { values, errors } = validateAttributes(phone, {
    accessoires: ["Écouteurs"],
    annee: 1900,
    contenance: { amount: 5, unit: "kg" },
    expiration: "2027-02-30",
    ingredients: "x".repeat(21),
    bio: false,
  });
  assert.equal(errors.etat, "Indique : État");
  assert.match(errors.accessoires, /choix inconnu/);
  assert.match(errors.annee, /au moins 1950/);
  assert.match(errors.contenance, /unité attendue : ml, L/);
  assert.match(errors.expiration, /date invalide/);
  assert.match(errors.ingredients, /20 caractères/);
  assert.equal(values.bio, undefined, "une case non cochée n'est pas gardée");
  assert.equal(attributesErrorMessage(errors), "Indique : État (et 5 autres)");
}

// Vide = absent ; mauvais types refusés ; entrée illisible.
{
  assert.deepEqual(cleanAttributeValue(phone[0], "   "), {});
  assert.deepEqual(cleanAttributeValue(phone[4], ""), {});
  assert.deepEqual(cleanAttributeValue(phone[6], { amount: "", unit: "ml" }), {});
  assert.match(cleanAttributeValue(phone[4], "douze").error!, /nombre attendu/);
  assert.match(cleanAttributeValue(phone[4], "1e3").error!, /nombre attendu/);
  assert.match(cleanAttributeValue(phone[6], { amount: -1, unit: "ml" }).error!, /supérieur à 0/);
  assert.match(cleanAttributeValue(phone[3], ["Chargeur", "Câble", "Chargeur", 3]).error!, /liste attendue/);
  assert.match(cleanAttributeValue(phone[7], "oui").error!, /oui ou non/);
  assert.deepEqual(validateAttributes(phone, "texte").errors, { _: "Caractéristiques illisibles" });
  assert.deepEqual(validateAttributes(phone, []).errors, { _: "Caractéristiques illisibles" });
  // Rien d'envoyé : seuls les obligatoires manquent.
  assert.deepEqual(Object.keys(validateAttributes(phone, undefined).errors), ["etat"]);
  assert.match(
    cleanAttributeValue({ key: "x", label: "X", type: "multi", options: ["A", "B", "C"], maxItems: 2 }, ["A", "B", "C"])
      .error!,
    /2 choix au plus/,
  );
}

// Texte sur la fiche, dans l'ordre des champs.
{
  const { values } = validateAttributes(phone, {
    kilometrage: 1500.25,
    etat: "Occasion",
    contenance: { amount: 1.5, unit: "L" },
    accessoires: ["Chargeur", "Câble"],
    expiration: "2027-01-05",
    bio: true,
  });
  assert.deepEqual(attributeLines(phone, values), [
    { key: "etat", label: "État", text: "Occasion" },
    { key: "accessoires", label: "Accessoires", text: "Chargeur, Câble" },
    { key: "kilometrage", label: "Kilométrage", text: "1500,25 km" },
    { key: "contenance", label: "Contenance", text: "1,5 L" },
    { key: "bio", label: "Bio", text: "Oui" },
    { key: "expiration", label: "Date d'expiration", text: "05/01/2027" },
  ]);
  // Valeur d'un mauvais type (base abîmée) : ignorée, jamais d'erreur.
  assert.equal(attributeText(phone[4], "2024"), null);
  assert.deepEqual(attributeLines(phone, { annee: "x", marque: "LG" }), [
    { key: "marque", label: "Marque", text: "LG" },
  ]);
  assert.deepEqual(readAttributeValues(null), {});
  assert.deepEqual(readAttributeValues(["x"]), {});
}

// Définitions : contrôlées avant d'être enregistrées par l'équipe.
{
  assert.equal(attributeFieldsSchema.safeParse(phone).success, true);
  const bad = (fields: unknown) => {
    const result = attributeFieldsSchema.safeParse(fields);
    assert.equal(result.success, false);
    return result.error!.issues[0].message;
  };
  assert.match(bad([{ key: "Marque", label: "Marque", type: "text" }]), /Clé/);
  assert.match(bad([phone[0], phone[0]]), /Clé en double : marque/);
  assert.match(bad([{ key: "etat", label: "État", type: "choice" }]), /options/);
  assert.match(bad([{ key: "poids", label: "Poids", type: "measure" }]), /unité/);
  assert.match(bad([{ key: "n", label: "N", type: "number", min: 5, max: 1 }]), /minimum dépasse/);
  assert.match(bad([{ key: "ok", label: "OK", type: "toggle", required: true }]), /case à cocher/);
  assert.match(
    bad([{ key: "s", label: "Système", type: "choice", options: ["EU", "US"], default: "FR" }]),
    /valeur par défaut refusée/,
  );
  assert.equal(
    attributeFieldsSchema.safeParse([{ key: "s", label: "Système", type: "choice", options: ["EU"], default: "EU" }])
      .success,
    true,
  );
  assert.equal(
    categorySchemaInput.safeParse({
      fields: [],
      sizes: { label: "Dimensions", one: "Dimension", presets: ["160 × 200 cm"], custom: true, dimension: true },
      colors: true,
    }).success,
    true,
  );
  assert.equal(
    categorySchemaInput.safeParse({
      fields: [],
      sizes: { label: "Tailles", one: "Taille", presets: ["x".repeat(21)], custom: true },
      colors: true,
    }).success,
    false,
    "une taille trop longue serait refusée par l'API articles",
  );
  // Base abîmée : schéma vide, jamais d'erreur.
  assert.deepEqual(readCategorySchema({ fields: [{ key: 1 }], sizes: { label: "" }, colors: false }), {
    fields: [],
    sizes: null,
    colors: false,
  });
}

console.log("product attributes: ok");
