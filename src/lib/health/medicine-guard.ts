/**
 * Médicaments : pas encore autorisés sur Kuetu Shop (parapharmacie seulement,
 * en attendant l'avis juridique). Un article dont le titre ou la description
 * nomme un médicament connu est refusé, quelle que soit la catégorie et
 * quoi que le vendeur ait coché : une case ne suffit jamais à autoriser un
 * médicament.
 *
 * Liste volontairement courte (principes actifs et termes sans ambiguïté) :
 * « vitamine C 500 mg », « crème solaire » ou « pansement » restent acceptés.
 * Le contrôle humain (signalements, équipe) reste la vraie barrière.
 */

export const MEDICINE_MESSAGE =
  "Kuetu Shop ne vend pas encore de médicaments : seuls les produits de parapharmacie (soins, hygiène, compléments, matériel) sont acceptés.";

/** Mots repliés (sans accents, minuscules), comparés mot à mot. */
const MEDICINE_WORDS = [
  // Antibiotiques et anti-infectieux
  "antibiotique",
  "amoxicilline",
  "amoxiciline",
  "ampicilline",
  "augmentin",
  "azithromycine",
  "ciprofloxacine",
  "doxycycline",
  "metronidazole",
  "flagyl",
  "cotrimoxazole",
  "bactrim",
  "ceftriaxone",
  "gentamicine",
  "erythromycine",
  "tetracycline",
  "fluconazole",
  "ketoconazole",
  "griseofulvine",
  "ivermectine",
  "albendazole",
  "mebendazole",
  // Antipaludiques
  "artesunate",
  "artemether",
  "coartem",
  "quinine",
  "chloroquine",
  "amodiaquine",
  "sulfadoxine",
  "fansidar",
  "primaquine",
  // Douleur, fièvre, anti-inflammatoires
  "paracetamol",
  "doliprane",
  "efferalgan",
  "dafalgan",
  "ibuprofene",
  "ibuprofen",
  "diclofenac",
  "voltarene",
  "aspirine",
  "tramadol",
  "codeine",
  "morphine",
  "ketamine",
  "diazepam",
  "valium",
  // Maladies chroniques et autres
  "insuline",
  "metformine",
  "amlodipine",
  "captopril",
  "nifedipine",
  "omeprazole",
  "prednisolone",
  "prednisone",
  "dexamethasone",
  "salbutamol",
  "ventoline",
  "sildenafil",
  "viagra",
  "tadalafil",
  "misoprostol",
  "cytotec",
  "oxytocine",
  "levonorgestrel",
];

/** Expressions de plusieurs mots (repliées). */
const MEDICINE_PHRASES = ["sur ordonnance", "ordonnance obligatoire", "solution injectable", "ampoule injectable"];

const WORDS = new Set(MEDICINE_WORDS);

function fold(text: string) {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** Le mot ou l'expression de médicament trouvé, ou null. */
export function medicineMatch(...texts: (string | null | undefined)[]) {
  const text = fold(texts.filter(Boolean).join(" "));
  if (!text) return null;
  const phrase = MEDICINE_PHRASES.find((item) => ` ${text} `.includes(` ${item} `));
  if (phrase) return phrase;
  for (const word of text.split(" ")) {
    // Pluriel simple : « antibiotiques ».
    const single = word.endsWith("s") ? word.slice(0, -1) : word;
    if (WORDS.has(word) || WORDS.has(single)) return word;
  }
  return null;
}

export class MedicineError extends Error {
  readonly code = "MEDICINE_NOT_ALLOWED";
  readonly status = 422;
  constructor(readonly word: string) {
    super(MEDICINE_MESSAGE);
    this.name = "MedicineError";
  }
}

/** Lève une `MedicineError` si le titre ou la description nomme un médicament. */
export function assertNotMedicine(title?: string | null, description?: string | null) {
  const word = medicineMatch(title, description);
  if (word) throw new MedicineError(word);
}
