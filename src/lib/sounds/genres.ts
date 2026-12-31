/**
 * Genres et ambiances de la bibliothèque de sons, et ambiance attendue pour
 * chaque catégorie d'article. Copie identique côté app :
 * ShipShop/src/sounds/genres.ts (garder les deux fichiers alignés).
 */

export const SOUND_GENRES = [
  "afrobeats",
  "amapiano",
  "rnb",
  "rumba",
  "coupe-decale",
  "highlife",
  "dancehall",
  "zouk",
  "afro-house",
  "hiphop",
  "chill",
  "cinematic",
] as const;

export type SoundGenre = (typeof SOUND_GENRES)[number];

export const GENRE_LABELS: Record<SoundGenre, string> = {
  afrobeats: "Afro",
  amapiano: "Amapiano",
  rnb: "RnB",
  rumba: "Rumba",
  "coupe-decale": "Coupé-décalé",
  highlife: "Highlife",
  dancehall: "Dancehall",
  zouk: "Zouk",
  "afro-house": "Afro house",
  hiphop: "Hip-hop",
  chill: "Chill",
  cinematic: "Cinéma",
};

/** Puces affichées dans la feuille des sons (les plus demandées d'abord). */
export const GENRE_CHIPS: readonly SoundGenre[] = [
  "afrobeats",
  "amapiano",
  "rnb",
  "rumba",
  "coupe-decale",
  "chill",
];

export const SOUND_MOODS = [
  "festif",
  "chic",
  "doux",
  "romantique",
  "chaleureux",
  "urbain",
  "energique",
  "calme",
] as const;

export type SoundMood = (typeof SOUND_MOODS)[number];

export type SoundIntent = {
  /** Genres préférés, du plus adapté au moins adapté. */
  genres: readonly SoundGenre[];
  moods: readonly SoundMood[];
  /** 1 calme, 2 moyen, 3 énergique. */
  energy: 1 | 2 | 3;
};

export const DEFAULT_INTENT: SoundIntent = {
  genres: ["afrobeats", "amapiano", "rnb"],
  moods: ["festif"],
  energy: 2,
};

const FASHION: SoundIntent = {
  genres: ["afrobeats", "amapiano", "afro-house"],
  moods: ["festif", "chic"],
  energy: 3,
};

/** Ambiance attendue selon la catégorie de l'article (catalog-category). */
export const INTENT_BY_CATEGORY: Record<string, SoundIntent> = {
  Mode: FASHION,
  Vêtements: FASHION,
  Chaussures: FASHION,
  "Sacs & bijoux": FASHION,
  Beauté: { genres: ["rnb", "zouk", "chill"], moods: ["doux", "romantique", "chic"], energy: 1 },
  Parfum: { genres: ["rnb", "zouk", "chill"], moods: ["doux", "romantique", "chic"], energy: 1 },
  Savon: { genres: ["rnb", "zouk", "chill"], moods: ["doux", "romantique", "chic"], energy: 1 },
  Lotion: { genres: ["rnb", "zouk", "chill"], moods: ["doux", "romantique", "chic"], energy: 1 },
  Coiffure: { genres: ["rnb", "afrobeats", "zouk"], moods: ["doux", "chic"], energy: 2 },
  Tech: { genres: ["afro-house", "hiphop", "cinematic"], moods: ["urbain", "energique"], energy: 2 },
  Gaming: { genres: ["hiphop", "afro-house", "cinematic"], moods: ["energique", "urbain"], energy: 3 },
  Aliment: { genres: ["rumba", "highlife", "afrobeats"], moods: ["chaleureux", "festif"], energy: 2 },
  Maison: { genres: ["chill", "rnb", "rumba"], moods: ["calme", "chaleureux"], energy: 1 },
  Livres: { genres: ["chill", "cinematic"], moods: ["calme"], energy: 1 },
  Santé: { genres: ["chill", "rnb"], moods: ["calme", "doux"], energy: 1 },
  Auto: { genres: ["hiphop", "cinematic", "afro-house"], moods: ["urbain", "energique"], energy: 3 },
  Sport: { genres: ["amapiano", "afro-house", "hiphop"], moods: ["energique"], energy: 3 },
};

export function intentForCategory(category?: string | null): SoundIntent {
  return (category && INTENT_BY_CATEGORY[category]) || DEFAULT_INTENT;
}

export function isSoundGenre(value: unknown): value is SoundGenre {
  return typeof value === "string" && (SOUND_GENRES as readonly string[]).includes(value);
}

export function isSoundMood(value: unknown): value is SoundMood {
  return typeof value === "string" && (SOUND_MOODS as readonly string[]).includes(value);
}

/** Genre déduit des mots-clés d'une source (tags Openverse, titre…). */
export function guessGenre(words: string): SoundGenre | null {
  const text = words.toLowerCase();
  const rules: [RegExp, SoundGenre][] = [
    [/amapiano|log drum/, "amapiano"],
    [/afro ?house|afrohouse/, "afro-house"],
    [/afro ?beats?|afro ?pop|naija|afrofusion|afro fusion/, "afrobeats"],
    [/rumba|soukous|ndombolo|sebene/, "rumba"],
    [/coup[eé][ -]?d[eé]cal[eé]|zouglou/, "coupe-decale"],
    [/highlife|makossa|bongo|palm ?wine/, "highlife"],
    [/dancehall|reggae/, "dancehall"],
    [/zouk|kizomba|kompa/, "zouk"],
    [/\br ?& ?b\b|\brnb\b|neo ?soul|\bsoul\b/, "rnb"],
    [/hip ?hop|trap|rap\b|boom ?bap/, "hiphop"],
    [/cinemat|epic|orchestr|trailer/, "cinematic"],
    [/lounge|chill|lo-?fi|jazz|acoustic|ambient/, "chill"],
  ];
  for (const [pattern, genre] of rules) {
    if (pattern.test(text)) return genre;
  }
  return null;
}

/** Énergie par défaut d'un genre (si le son n'en a pas). */
export function genreEnergy(genre?: string | null): 1 | 2 | 3 {
  switch (genre) {
    case "amapiano":
    case "afro-house":
    case "coupe-decale":
    case "dancehall":
      return 3;
    case "rnb":
    case "zouk":
    case "chill":
      return 1;
    default:
      return 2;
  }
}
