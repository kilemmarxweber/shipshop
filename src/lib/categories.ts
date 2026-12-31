export const CATEGORIES = [
  { id: "Tech", label: "Tech", fill: "bg-[#0A84FF]", gradient: "bg-[#0A84FF]" },
  {
    id: "Vêtements",
    label: "Vêtements",
    fill: "bg-[#FF375F]",
    gradient: "bg-[#FF375F]",
  },
  {
    id: "Chaussures",
    label: "Chaussures",
    fill: "bg-[#C2410C]",
    gradient: "bg-[#C2410C]",
  },
  {
    id: "Sacs & bijoux",
    label: "Sacs & bijoux",
    fill: "bg-[#B45309]",
    gradient: "bg-[#B45309]",
  },
  {
    id: "Aliment",
    label: "Aliment",
    fill: "bg-[#FF9500]",
    gradient: "bg-[#FF9500]",
  },
  {
    id: "Maison",
    label: "Maison",
    fill: "bg-[#64D2FF]",
    gradient: "bg-[#64D2FF]",
  },
  {
    id: "Gaming",
    label: "Gaming",
    fill: "bg-[#5E5CE6]",
    gradient: "bg-[#5E5CE6]",
  },
  {
    id: "Beauté",
    label: "Beauté & soins",
    fill: "bg-[#BF5AF2]",
    gradient: "bg-[#BF5AF2]",
  },
  {
    id: "Parfum",
    label: "Parfum",
    fill: "bg-[#8B5CF6]",
    gradient: "bg-[#8B5CF6]",
  },
  {
    id: "Savon",
    label: "Savon",
    fill: "bg-[#0E9F8A]",
    gradient: "bg-[#0E9F8A]",
  },
  {
    id: "Lotion",
    label: "Lotion",
    fill: "bg-[#DB2777]",
    gradient: "bg-[#DB2777]",
  },
  {
    id: "Coiffure",
    label: "Coiffure",
    fill: "bg-[#FF6482]",
    gradient: "bg-[#FF6482]",
  },
  /** Parapharmacie et matériel : les médicaments ne sont pas encore acceptés. */
  {
    id: "Santé",
    label: "Santé",
    fill: "bg-[#059669]",
    gradient: "bg-[#059669]",
  },
  { id: "Auto", label: "Auto", fill: "bg-[#636366]", gradient: "bg-[#636366]" },
  {
    id: "Livres",
    label: "Livres",
    fill: "bg-[#FF9F0A]",
    gradient: "bg-[#FF9F0A]",
  },
  {
    id: "Sport",
    label: "Sport",
    fill: "bg-[#30D158]",
    gradient: "bg-[#30D158]",
  },
] as const;

export type CategoryId = (typeof CATEGORIES)[number]["id"];

/**
 * « Mode » regroupait vêtements, chaussures, sacs et même des parfums. Elle
 * n'est plus proposée, mais des articles la portent encore et les APK déjà
 * installés l'envoient : elle reste comprise partout.
 */
export const LEGACY_FASHION = "Mode";
export const FASHION: readonly string[] = ["Vêtements", "Chaussures", "Sacs & bijoux"];

/** Rangement du choix de catégorie : la mode et la beauté se détaillent. */
export const CATEGORY_GROUPS: readonly { title: string; items: readonly CategoryId[] }[] = [
  { title: "Mode", items: ["Vêtements", "Chaussures", "Sacs & bijoux"] },
  { title: "Beauté et santé", items: ["Parfum", "Savon", "Lotion", "Beauté", "Coiffure", "Santé"] },
  { title: "Maison et autres", items: ["Tech", "Maison", "Aliment", "Auto", "Gaming", "Livres", "Sport"] },
];

/** Choix à part de « Beauté & soins » : même musique, mêmes styles, même filtre large. */
export const CARE: readonly string[] = ["Parfum", "Savon", "Lotion"];

/** Famille d'une catégorie : musique, modèles et styles n'en ont qu'un pour toute la mode. */
export function categoryFamily(category?: string | null) {
  if (category && FASHION.includes(category)) return LEGACY_FASHION;
  return category && CARE.includes(category) ? "Beauté" : (category ?? "");
}

/** Catégories à chercher pour un filtre. Un article encore en « Mode » reste trouvé. */
export function categoryFilter(category: string): string[] {
  if (category === LEGACY_FASHION) return [LEGACY_FASHION, ...FASHION];
  if (category === "Vêtements") return ["Vêtements", LEGACY_FASHION];
  // « Beauté & soins » montre aussi les parfums, savons et lotions.
  if (category === "Beauté") return ["Beauté", ...CARE];
  return [category];
}

const FASHION_WORDS: [string, RegExp][] = [
  [
    "Chaussures",
    /^(chaussure|basket|sneaker|escarpin|sandale|sandalette|botte|bottine|mocassin|babouche|tong|claquette|ballerine|mule|espadrille|crampon|talon|pantoufle)$/,
  ],
  [
    "Sacs & bijoux",
    /^(sac|sacoche|cabas|pochette|portefeuille|valise|cartable|montre|bijou|collier|bracelet|bague|boucle|chaine|chainette|pendentif|ceinture|lunette)$/,
  ],
  ["Parfum", /^(parfum|deodorant)$/],
  ["Savon", /^savon$/],
  ["Lotion", /^lotion$/],
  ["Beauté", /^(pommade|maquillage|vernis|gloss|mascara|serum|cosmetique)$/],
  [
    "Vêtements",
    /^(robe|ensemble|chemise|chemisier|blouse|tshirt|shirt|tee|polo|pull|sweat|gilet|veste|manteau|trench|blazer|costume|tailleur|pantalon|jean|jupe|short|combishort|combinaison|tunique|kaftan|boubou|pagne|pyjama|nuisette|debardeur|survetement|uniforme|lingerie|chapeau|casquette)$/,
  ],
];

/**
 * Range un article « Mode » d'après son titre : le premier mot reconnu décide
 * (« Robe portefeuille » est une robe). Sans mot connu, c'est un vêtement.
 */
export function splitFashion(title: string): string {
  const words = title
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/t[- ]shirt/g, "tshirt")
    .split(/[^a-z0-9]+/);
  for (const word of words) {
    const single = word.replace(/(?<=..)[sx]$/, "");
    const hit = FASHION_WORDS.find(([, rule]) => rule.test(single) || rule.test(word));
    if (hit) return hit[0];
  }
  return "Vêtements";
}

/** Catégorie à enregistrer : seule « Mode » (anciens APK) est convertie. */
export function storedCategory(category: string, title: string) {
  return category === LEGACY_FASHION ? splitFashion(title) : category;
}
