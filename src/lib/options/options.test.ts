import assert from "node:assert/strict";
import {
  checkOptionGroups,
  cleanBuyerNote,
  describeOptions,
  hasPaidOptions,
  needsOptions,
  OPTION_GROUPS_MAX,
  OptionInputError,
  optionsKeyOf,
  orderOptions,
  orderOptionsLabel,
  pickOptions,
  type StoredOptionGroup,
} from "./options";

function throwsCode(fn: () => unknown, code: string, status = 400, text?: RegExp) {
  assert.throws(fn, (error: unknown) => {
    assert.ok(error instanceof OptionInputError, String(error));
    assert.equal(error.code, code);
    assert.equal(error.status, status);
    if (text) assert.match(error.message, text);
    return true;
  });
}

// --- checkOptionGroups : saisie du vendeur ---
{
  const rows = checkOptionGroups([
    {
      name: " Accompagnement ",
      required: true,
      options: [{ name: "Frites" }, { name: " Riz ", priceCents: 0 }, { name: "Plantain", priceCents: 500 }],
    },
    { name: "Suppléments", maxSelect: 2, options: [{ name: "Fromage", priceCents: 1000 }, { name: "Œuf", priceCents: 700 }] },
  ]);
  assert.equal(rows.length, 2);
  assert.deepEqual(
    rows.map((row) => [row.name, row.required, row.minSelect, row.maxSelect, row.position]),
    [
      ["Accompagnement", true, 1, 1, 0],
      ["Suppléments", false, 0, 2, 1],
    ],
  );
  assert.deepEqual(rows[0].options.map((option) => [option.name, option.priceCents, option.isAvailable, option.position]), [
    ["Frites", 0, true, 0],
    ["Riz", 0, true, 1],
    ["Plantain", 500, true, 2],
  ]);
  // Ids gardés : les paniers en cours restent valables.
  const kept = checkOptionGroups([{ id: "g1", name: "Sauce", options: [{ id: "o1", name: "Piment" }] }]);
  assert.equal(kept[0].id, "g1");
  assert.equal(kept[0].options[0].id, "o1");
  // Facultatif : jamais de minimum, même envoyé.
  assert.equal(checkOptionGroups([{ name: "Sauce", minSelect: 1, options: [{ name: "Piment" }] }])[0].minSelect, 0);
  // Obligatoire avec minimum 2 sur 3.
  assert.equal(
    checkOptionGroups([
      { name: "Garnitures", required: true, minSelect: 2, maxSelect: 3, options: [{ name: "A" }, { name: "B" }, { name: "C" }] },
    ])[0].minSelect,
    2,
  );
  assert.deepEqual(checkOptionGroups([]), []);
}
{
  // Erreurs claires.
  throwsCode(() => checkOptionGroups([{ name: "Sauce", options: [] }]), "OPTIONS_INVALID", 400, /une option|groupe/);
  throwsCode(() => checkOptionGroups([{ name: "", options: [{ name: "A" }] }]), "OPTIONS_INVALID");
  throwsCode(() => checkOptionGroups([{ name: "Sauce", options: [{ name: "A", priceCents: -1 }] }]), "OPTIONS_INVALID");
  throwsCode(() => checkOptionGroups([{ name: "Sauce", options: [{ name: "A", priceCents: 1.5 }] }]), "OPTIONS_INVALID");
  throwsCode(() => checkOptionGroups("pas une liste"), "OPTIONS_INVALID");
  throwsCode(
    () => checkOptionGroups(Array.from({ length: OPTION_GROUPS_MAX + 1 }, (_, i) => ({ name: `G${i}`, options: [{ name: "A" }] }))),
    "OPTIONS_INVALID",
    400,
    new RegExp(`${OPTION_GROUPS_MAX} groupes`),
  );
  throwsCode(
    () => checkOptionGroups([{ name: "Sauce", options: [{ name: "A" }] }, { name: "sauce", options: [{ name: "B" }] }]),
    "OPTIONS_INVALID",
    400,
    /Deux groupes/,
  );
  throwsCode(
    () => checkOptionGroups([{ name: "Sauce", options: [{ name: "Piment" }, { name: "piment " }] }]),
    "OPTIONS_INVALID",
    400,
    /deux options/,
  );
  throwsCode(
    () => checkOptionGroups([{ name: "Sauce", maxSelect: 3, options: [{ name: "A" }, { name: "B" }] }]),
    "OPTIONS_INVALID",
    400,
    /pas plus de choix/,
  );
  throwsCode(
    () => checkOptionGroups([{ name: "Sauce", required: true, minSelect: 3, maxSelect: 2, options: [{ name: "A" }, { name: "B" }, { name: "C" }] }]),
    "OPTIONS_INVALID",
    400,
    /minimum/,
  );
  throwsCode(
    () => checkOptionGroups([{ name: "A", options: [{ id: "x", name: "1" }] }, { name: "B", options: [{ id: "x", name: "2" }] }]),
    "OPTIONS_INVALID",
    400,
    /deux fois/,
  );
}

// --- pickOptions : choix du client ---
const groups: StoredOptionGroup[] = [
  {
    id: "g2",
    name: "Suppléments",
    required: false,
    minSelect: 0,
    maxSelect: 2,
    position: 1,
    options: [
      { id: "fromage", name: "Fromage", priceCents: 1000, isAvailable: true, position: 0 },
      { id: "oeuf", name: "Œuf", priceCents: 700, isAvailable: true, position: 1 },
      { id: "bacon", name: "Bacon", priceCents: 1500, isAvailable: false, position: 2 },
    ],
  },
  {
    id: "g1",
    name: "Accompagnement",
    required: true,
    minSelect: 1,
    maxSelect: 1,
    position: 0,
    options: [
      { id: "frites", name: "Frites", priceCents: 0, isAvailable: true, position: 0 },
      { id: "plantain", name: "Plantain", priceCents: 500, isAvailable: true, position: 1 },
    ],
  },
];
{
  const result = pickOptions(groups, ["oeuf", "plantain", "fromage"]);
  // Ordre du menu, pas l'ordre d'envoi.
  assert.deepEqual(
    result.picked.map((option) => option.name),
    ["Plantain", "Fromage", "Œuf"],
  );
  assert.equal(result.optionsCents, 2200);
  assert.equal(result.picked[0].group, "Accompagnement");
  // Doublon envoyé : compté une fois.
  assert.equal(pickOptions(groups, ["frites", "frites"]).picked.length, 1);
  assert.equal(pickOptions(groups, ["frites"]).optionsCents, 0);
  // Sans groupe : rien à choisir.
  assert.deepEqual(pickOptions([], undefined), { picked: [], optionsCents: 0 });
  assert.deepEqual(pickOptions([], []), { picked: [], optionsCents: 0 });

  throwsCode(() => pickOptions(groups, []), "OPTION_REQUIRED", 400, /Choisis une option pour « Accompagnement »/);
  throwsCode(() => pickOptions(groups, null), "OPTION_REQUIRED");
  throwsCode(() => pickOptions(groups, ["frites", "plantain"]), "OPTION_TOO_MANY", 400, /un seul choix/);
  throwsCode(() => pickOptions(groups, ["frites", "fromage", "oeuf", "bacon"]), "OPTION_UNAVAILABLE", 409, /Bacon/);
  throwsCode(() => pickOptions(groups, ["frites", "inconnue"]), "OPTION_UNKNOWN", 409);
  // Option d'un autre article : inconnue ici.
  throwsCode(() => pickOptions([], ["frites"]), "OPTION_UNKNOWN", 409);
  const many: StoredOptionGroup[] = [
    { ...groups[1], id: "g3", name: "Garnitures", minSelect: 2, maxSelect: 2 },
  ];
  throwsCode(() => pickOptions(many, ["frites"]), "OPTION_REQUIRED", 400, /au moins 2/);
}

// --- describeOptions : ligne de panier, sans lever d'erreur ---
{
  const fine = describeOptions(groups, ["plantain"]);
  assert.equal(fine.problem, null);
  assert.equal(fine.optionsCents, 500);
  const gone = describeOptions(groups, ["plantain", "bacon"]);
  assert.match(gone.problem ?? "", /Bacon/);
  assert.deepEqual(
    gone.picked.map((option) => option.name),
    ["Plantain", "Bacon"],
  );
  assert.equal(gone.optionsCents, 2000);
  const missing = describeOptions(groups, []);
  assert.match(missing.problem ?? "", /Accompagnement/);
}

// --- Clé de ligne, note, drapeaux ---
{
  assert.equal(optionsKeyOf(["b", "a", "b"]), "a,b");
  assert.equal(optionsKeyOf(["a", "b"]), optionsKeyOf(["b", "a"]));
  assert.equal(optionsKeyOf(undefined), "");
  assert.equal(optionsKeyOf([]), "");
  assert.equal(cleanBuyerNote("  sans   oignons \n merci "), "sans oignons merci");
  assert.equal(cleanBuyerNote("   "), null);
  assert.equal(cleanBuyerNote(null), null);
  assert.equal(cleanBuyerNote("x".repeat(500))?.length, 300);
  assert.equal(needsOptions(groups), true);
  assert.equal(needsOptions([groups[0]]), false);
  assert.equal(hasPaidOptions(groups), true);
  assert.equal(hasPaidOptions([{ options: [{ priceCents: 0 }] }]), false);
}

// --- orderOptions : JSON figé sur la commande ---
{
  const stored = pickOptions(groups, ["frites", "fromage"]).picked;
  assert.deepEqual(orderOptions(JSON.parse(JSON.stringify(stored))), stored);
  assert.equal(orderOptionsLabel(stored), "Frites, Fromage");
  assert.deepEqual(orderOptions(null), []);
  assert.deepEqual(orderOptions({ name: "x" }), []);
  assert.deepEqual(orderOptions([null, 3, { name: "" }, { priceCents: 5 }]), []);
  assert.deepEqual(orderOptions([{ name: "Sauce", priceCents: -4 }])[0].priceCents, 0);
  assert.deepEqual(orderOptions([{ name: "Sauce", priceCents: "12" }])[0].priceCents, 0);
}

console.log("options : OK");
