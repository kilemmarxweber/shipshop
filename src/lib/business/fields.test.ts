import assert from "node:assert/strict";
import {
  businessFieldsSchema,
  businessInfoErrorMessage,
  businessStatus,
  businessTypeId,
  cleanMainCategories,
  matchesBusinessType,
  parseBusinessFields,
  publicBusinessInfo,
  readBusinessInfo,
  validateBusinessInfo,
  type BusinessField,
} from "./fields";

const isPhoto = (url: string) => url.startsWith("/uploads/");

const pharmacy: BusinessField[] = [
  { key: "licenseNumber", label: "Numéro d’autorisation", type: "text", required: true, max: 20 },
  { key: "pharmacist", label: "Pharmacien responsable", type: "text", required: true },
  { key: "licensePhoto", label: "Photo de l’autorisation", type: "photo", required: true, private: true },
  { key: "legalId", label: "RCCM", type: "text" },
];
const restaurant: BusinessField[] = [
  { key: "cuisine", label: "Type de cuisine", type: "multi", required: true, options: ["Congolaise", "Grillades"] },
  { key: "service", label: "Service", type: "multi", required: true, options: ["Sur place", "Livraison"] },
  { key: "prepTime", label: "Préparation", type: "choice", options: ["15 à 30 min"] },
  { key: "preorder", label: "À l’avance", type: "toggle" },
  { key: "deliveryInfo", label: "Livraison", type: "textarea" },
];

// Champs obligatoires manquants : une erreur par champ, rien d'enregistré.
{
  const { info, errors } = validateBusinessInfo(pharmacy, {}, isPhoto);
  assert.deepEqual(info, {});
  assert.deepEqual(Object.keys(errors).sort(), ["licenseNumber", "licensePhoto", "pharmacist"]);
  assert.equal(businessInfoErrorMessage(pharmacy, errors), "Numéro d’autorisation : Champ obligatoire");
}

// Pharmacie complète : textes nettoyés, clé inconnue ignorée.
{
  const { info, errors } = validateBusinessInfo(
    pharmacy,
    { licenseNumber: "  AUT-123 ", pharmacist: "Dr Mbala", licensePhoto: "/uploads/a.jpg", hack: "x" },
    isPhoto,
  );
  assert.deepEqual(errors, {});
  assert.deepEqual(info, { licenseNumber: "AUT-123", pharmacist: "Dr Mbala", licensePhoto: "/uploads/a.jpg" });
  // Le public ne voit ni la photo ni les champs privés.
  assert.deepEqual(publicBusinessInfo(pharmacy, info), { licenseNumber: "AUT-123", pharmacist: "Dr Mbala" });
}

// Photo venue d'ailleurs, texte trop long.
{
  const { errors } = validateBusinessInfo(
    pharmacy,
    { licenseNumber: "x".repeat(21), pharmacist: "A", licensePhoto: "https://evil.example/a.jpg" },
    isPhoto,
  );
  assert.equal(errors.licenseNumber, "20 caractères au plus");
  assert.match(errors.licensePhoto, /Photo invalide/);
}

// Restaurant : choix multiples dédoublonnés, choix inconnu refusé, interrupteur.
{
  const ok = validateBusinessInfo(
    restaurant,
    { cuisine: ["Congolaise", "Congolaise", " Grillades "], service: ["Livraison"], prepTime: "15 à 30 min", preorder: true },
    isPhoto,
  );
  assert.deepEqual(ok.errors, {});
  assert.deepEqual(ok.info, {
    cuisine: ["Congolaise", "Grillades"],
    service: ["Livraison"],
    prepTime: "15 à 30 min",
    preorder: true,
  });
  const bad = validateBusinessInfo(restaurant, { cuisine: ["Martienne"], service: [], prepTime: "2 jours" }, isPhoto);
  assert.equal(bad.errors.cuisine, "Choix inconnu");
  assert.equal(bad.errors.service, "Choisis au moins une réponse");
  assert.equal(bad.errors.prepTime, "Choix inconnu");
  // Rien d'envoyé du tout (corps absent) : mêmes contrôles.
  assert.equal(Object.keys(validateBusinessInfo(restaurant, null, isPhoto).errors).length, 2);
}

// Définitions abîmées en base : ignorées, sans planter.
{
  const parsed = parseBusinessFields([
    { key: "ok", label: "Bon champ", type: "text" },
    { key: "ok", label: "Doublon", type: "text" },
    { key: "Bad Key", label: "Clé invalide", type: "text" },
    { key: "choice", label: "Sans choix", type: "choice" },
    "n'importe quoi",
  ]);
  assert.deepEqual(parsed.map((field) => field.key), ["ok"]);
  assert.deepEqual(parseBusinessFields(null), []);
  // L'admin, lui, est prévenu des doublons.
  assert.equal(
    businessFieldsSchema.safeParse([
      { key: "aa", label: "Un", type: "text" },
      { key: "aa", label: "Deux", type: "text" },
    ]).success,
    false,
  );
}

// Réponses relues en base : seuls les formats connus passent.
assert.deepEqual(readBusinessInfo({ a: "x", b: ["y"], c: true, d: 3, e: [1] }), { a: "x", b: ["y"], c: true });
assert.deepEqual(readBusinessInfo("{}"), {});

// Catégories principales : connues seulement, sans doublon, 8 au plus.
assert.deepEqual(cleanMainCategories(["Tech", "Tech", "Aliment"]), ["Tech", "Aliment"]);
assert.equal(cleanMainCategories(["Médicaments"]), null);
assert.deepEqual(cleanMainCategories(undefined), []);

// Statut lisible : la vérification passe avant la publication.
assert.equal(businessStatus({ isActive: true, verification: "NOT_REQUIRED" }), "ACTIVE");
assert.equal(businessStatus({ isActive: true, verification: "APPROVED" }), "ACTIVE");
assert.equal(businessStatus({ isActive: false, verification: "PENDING" }), "PENDING_VERIFICATION");
assert.equal(businessStatus({ isActive: false, verification: "REJECTED" }), "REJECTED");
assert.equal(businessStatus({ isActive: false, verification: "NOT_REQUIRED" }), "SUSPENDED");
assert.equal(businessStatus({ isActive: true, suspendedAt: new Date(), verification: "APPROVED" }), "SUSPENDED");

// Recherche sans accents, par mot-clé, tous les mots exigés.
const patisserie = { label: "Pâtisserie", description: "Gâteaux, desserts", keywords: ["anniversaire"] };
assert.ok(matchesBusinessType(patisserie, "patis"));
assert.ok(matchesBusinessType(patisserie, "GATEAU"));
assert.ok(matchesBusinessType(patisserie, "anniv gâteaux"));
assert.ok(!matchesBusinessType(patisserie, "pharmacie"));
assert.ok(matchesBusinessType(patisserie, "  "));

// Identifiant d'un type créé dans l'admin.
assert.equal(businessTypeId("Maquis & Terrasse"), "maquis-terrasse");
assert.equal(businessTypeId("  Épicerie fine "), "epicerie-fine");

console.log("business fields: ok");
