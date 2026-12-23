/**
 * Recherche intelligente de sons (création / publication d'un article) :
 * bibliothèque et sons libres en ligne. Code pur, testé sans base :
 *   node --import tsx src/lib/sounds/match.test.ts
 *
 * - accents, majuscules et ponctuation ignorés ;
 * - mot partiel (« soukou », « gom ») et fautes de frappe (« rumab ») ;
 * - mots dans n'importe quel ordre ;
 * - synonymes de styles et d'ambiances (rumba ↔ soukous, ndombolo…) ;
 * - « instrumental », « beat », « sans voix »… = filtre, pas un mot à trouver ;
 * - titre, artiste et album comptent plus que le genre ou les tags.
 */
import { GENRE_LABELS, isSoundGenre } from "./genres";

/** Formes composées ramenées à un seul mot (texte déjà sans accents). */
const JOIN: [RegExp, string][] = [
  [/\br\s*(?:&|['’]?\s*n\s*['’]?)\s*b\b/gi, " rnb "],
  [/\bhip[\s-]*hop\b/gi, " hiphop "],
  [/\blo[\s-]*fi\b/gi, " lofi "],
  [/\bcoupe[\s-]*decale\b/gi, " coupedecale "],
  [/\bafro[\s-]*house\b/gi, " afrohouse "],
  [/\bafro[\s-]*beats?\b/gi, " afrobeats "],
  [/\blog[\s-]*drums?\b/gi, " logdrum "],
  [/\bsans\s+(?:voix|paroles?)\b|\bno\s+vocals?\b|\bwithout\s+vocals?\b/gi, " instrumental "],
];

const STOPWORDS = new Set([
  "le", "la", "les", "l", "de", "du", "des", "d", "un", "une", "et", "en", "a",
  "au", "aux", "pour", "avec", "sur", "the", "of", "and", "feat", "ft", "by",
  "son", "sons", "musique", "musiques", "music", "song", "chanson", "track", "titre",
]);

/** Mots qui demandent un son sans voix : ils filtrent au lieu d'être cherchés. */
const INSTRUMENTAL = new Set([
  "instrumental", "instrumentale", "instrumentals", "instru", "instrus",
  "beat", "beats", "karaoke", "playback",
]);

/** Styles et ambiances : un mot trouve aussi ses voisins. */
const GROUPS: readonly (readonly string[])[] = [
  ["rumba", "soukous", "ndombolo", "seben", "sebene", "congolaise", "congo"],
  ["afrobeats", "afrobeat", "afro", "afropop", "naija", "afrofusion"],
  ["amapiano", "yanos", "logdrum"],
  ["afrohouse", "house"],
  ["coupedecale", "zouglou"],
  ["highlife", "makossa", "palmwine"],
  ["dancehall", "reggae", "ragga"],
  ["zouk", "kizomba", "kompa", "konpa"],
  ["rnb", "soul", "neosoul"],
  ["hiphop", "rap", "trap", "boombap"],
  ["chill", "lofi", "lounge", "relax", "detente", "ambient", "calme", "zen"],
  ["cinematic", "cinema", "epic", "epique", "trailer", "orchestral", "film"],
  ["festif", "fete", "party", "ambiance", "danse", "dance", "joyeux", "happy"],
  ["romantique", "romance", "amour", "love"],
  ["doux", "douce", "soft", "tendre"],
  ["energique", "energie", "energy", "dynamique", "sport", "workout", "puissant"],
  ["chic", "luxe", "elegant", "classe", "glamour"],
  ["urbain", "urban", "street"],
  ["chaleureux", "chaleur", "warm"],
  ["jazz", "jazzy", "swing"],
  ["acoustique", "acoustic", "guitare", "guitar"],
];

export function normalize(text: string) {
  let out = text.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  for (const [pattern, to] of JOIN) out = out.replace(pattern, to);
  return out
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function words(text: string) {
  return normalize(text)
    .split(" ")
    .filter((word) => word && !STOPWORDS.has(word) && (word.length >= 2 || /\d/.test(word)));
}

/** Distance d'édition (inversion de 2 lettres = 1 faute), arrêtée au-delà de `max`. */
export function editDistance(a: string, b: string, max: number) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev2: number[] = [];
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i += 1) {
    const row = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let value = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        value = Math.min(value, prev2[j - 2] + 1);
      }
      row.push(value);
      rowMin = Math.min(rowMin, value);
    }
    if (rowMin > max) return max + 1;
    prev2 = prev;
    prev = row;
  }
  return prev[b.length];
}

/** Fautes tolérées selon la longueur du mot tapé. */
function typoBudget(term: string) {
  return term.length >= 7 ? 2 : term.length >= 4 ? 1 : 0;
}

const groupCache = new Map<string, ReadonlySet<string> | null>();

/** Groupe de synonymes d'un mot tapé (exact, début de mot ou 1 faute). */
export function synonymsOf(term: string): ReadonlySet<string> | null {
  if (groupCache.has(term)) return groupCache.get(term)!;
  const group =
    GROUPS.find((g) => g.includes(term)) ??
    (term.length >= 4 ? GROUPS.find((g) => g.some((w) => w.startsWith(term))) : undefined) ??
    (term.length >= 5 ? GROUPS.find((g) => g.some((w) => editDistance(term, w, 1) <= 1)) : undefined);
  const found = group ? new Set(group) : null;
  groupCache.set(term, found);
  return found;
}

export type SoundQuery = {
  /** Requête entière normalisée (bonus quand le titre la contient). */
  text: string;
  /** Mots à chercher (sans mots vides ni mots « instrumental »). */
  terms: string[];
  instrumental: boolean;
};

export function parseSoundQuery(raw: string, opts?: { instrumental?: boolean }): SoundQuery {
  const all = words(raw);
  return {
    text: normalize(raw),
    terms: [...new Set(all.filter((word) => !INSTRUMENTAL.has(word)))].slice(0, 8),
    instrumental: Boolean(opts?.instrumental) || all.some((word) => INSTRUMENTAL.has(word)),
  };
}

export type SoundDoc = {
  title: string;
  artist?: string | null;
  album?: string | null;
  genre?: string | null;
  moods?: readonly string[];
  tags?: readonly string[];
};

const WEIGHTS = { title: 3, artist: 2.5, album: 2, genre: 1.5, moods: 1, tags: 1 } as const;
type Field = keyof typeof WEIGHTS;
const FIELDS = Object.keys(WEIGHTS) as Field[];

function docWords(doc: SoundDoc): Record<Field, string[]> {
  const genre = doc.genre ?? "";
  return {
    title: words(doc.title),
    artist: words(doc.artist ?? ""),
    album: words(doc.album ?? ""),
    genre: words(`${genre} ${isSoundGenre(genre) ? GENRE_LABELS[genre] : ""}`),
    moods: words((doc.moods ?? []).join(" ")),
    tags: words((doc.tags ?? []).join(" ")),
  };
}

/** 0 à 1 : à quel point un mot tapé correspond à l'un des mots d'un champ. */
function termQuality(term: string, fieldWords: readonly string[]) {
  const group = synonymsOf(term);
  const budget = typoBudget(term);
  let best = 0;
  for (const word of fieldWords) {
    if (word === term) return 1;
    if (word.startsWith(term)) best = Math.max(best, term.length >= 3 ? 0.85 : 0.6);
    else if (term.length >= 3 && word.includes(term)) best = Math.max(best, 0.6);
    if (group?.has(word)) best = Math.max(best, 0.8);
    if (budget && best < 0.7) {
      const distance = editDistance(term, word, budget);
      if (distance <= budget) best = Math.max(best, distance === 1 ? 0.7 : 0.55);
    }
  }
  return best;
}

export function scoreSound(query: SoundQuery, doc: SoundDoc) {
  const fields = docWords(doc);
  let score = 0;
  let matched = 0;
  for (const term of query.terms) {
    let best = 0;
    for (const field of FIELDS) {
      best = Math.max(best, termQuality(term, fields[field]) * WEIGHTS[field]);
    }
    if (best > 0) {
      matched += 1;
      score += best;
    }
  }
  if (query.text.length >= 4 && normalize(doc.title).includes(query.text)) score += 2;
  return { score, coverage: query.terms.length ? matched / query.terms.length : 1 };
}

/** Son sans voix d'après son titre, son album, ses tags ou ses ambiances. */
export function isInstrumental(doc: SoundDoc) {
  const all = [doc.title, doc.album ?? "", ...(doc.tags ?? []), ...(doc.moods ?? [])].join(" ");
  return words(all).some((word) => INSTRUMENTAL.has(word));
}

/**
 * Trie (et filtre) selon la requête. Un seul mot : il doit être trouvé.
 * Plusieurs : si des sons les ont tous, eux seuls ; sinon ceux qui en ont
 * au moins la moitié. À égalité, l'ordre d'origine (popularité) est gardé.
 * `strict: false` (résultats déjà choisis par la source en ligne) : rien
 * n'est retiré, seul l'ordre change.
 */
export function rankByQuery<T>(
  items: readonly T[],
  toDoc: (item: T) => SoundDoc,
  query: SoundQuery,
  opts?: { strict?: boolean },
) {
  const strict = opts?.strict ?? true;
  const rows = items
    .map((item, index) => {
      const doc = toDoc(item);
      return { item, index, instrumental: isInstrumental(doc), ...scoreSound(query, doc) };
    })
    .filter((row) => !strict || !query.instrumental || row.instrumental);
  const complete = rows.some((row) => row.coverage === 1);
  const minCoverage = query.terms.length <= 1 || complete ? 1 : 0.5;
  return rows
    .filter((row) => !strict || query.terms.length === 0 || row.coverage >= minCoverage)
    .sort(
      (a, b) =>
        (query.instrumental ? Number(b.instrumental) - Number(a.instrumental) : 0) ||
        b.coverage - a.coverage ||
        b.score - a.score ||
        a.index - b.index,
    )
    .map((row) => row.item);
}

/** Mots collés par `normalize` : réécrits en clair pour la source en ligne. */
const SPELLED: Record<string, string> = {
  coupedecale: "coupe decale",
  hiphop: "hip hop",
  afrohouse: "afro house",
  logdrum: "log drum",
  palmwine: "palm wine",
};

/**
 * Mot envoyé à la source en ligne pour chaque groupe : son catalogue libre
 * est surtout en anglais (« doux » n'y trouve rien, « soft » si).
 */
const ONLINE_WORD: Record<string, string> = {
  afrobeats: "afrobeat",
  afrohouse: "afro house",
  coupedecale: "coupe decale",
  hiphop: "hip hop",
  festif: "party",
  romantique: "love",
  doux: "soft",
  energique: "energy",
  chic: "elegant",
  urbain: "urban",
  chaleureux: "warm",
  acoustique: "acoustic",
};

/** Forme « en ligne » d'un mot : style principal de son groupe, en anglais. */
function onlineWord(term: string) {
  const group = synonymsOf(term);
  const head = group ? [...group][0] : term;
  return ONLINE_WORD[head] ?? SPELLED[head] ?? head;
}

/** Mot connu (styles, ambiances) le plus proche d'un mot tapé : début de mot ou faute. */
function knownWord(term: string): string | null {
  const group = synonymsOf(term);
  if (!group || group.has(term)) return null;
  const all = [...group];
  return (
    all.find((w) => w.startsWith(term)) ??
    all.find((w) => editDistance(term, w, typoBudget(term)) <= typoBudget(term)) ??
    null
  );
}

/**
 * Requêtes Openverse (au plus `max`, lancées en parallèle). Openverse ne
 * comprend aucun opérateur (ni « ou », ni début de mot, ni faute tolérée)
 * et exige tous les mots : on lui envoie donc des requêtes simples —
 *   1. le texte tapé ;
 *   2. le même avec le mot complété ou corrigé (« soukou » → soukous,
 *      « rumab » → rumba) ;
 *   3. chaque style ou ambiance remplacé par son mot principal, en anglais
 *      (« soukous » → rumba, « doux » → soft), car le catalogue libre est
 *      petit et surtout anglophone.
 */
export function openverseQueries(query: SoundQuery, max = 3) {
  const spell = (word: string) => SPELLED[word] ?? word;
  const terms = query.terms.slice(0, 5);
  const suffix = query.instrumental ? ["instrumental"] : [];
  const make = (list: string[]) => [...list, ...suffix].join(" ").trim();
  const fixed = terms.map((term) => knownWord(term) ?? term);
  const queries = [make(terms.map(spell)), make(fixed.map(spell)), make(fixed.map(onlineWord))];
  return [...new Set(queries)].filter(Boolean).slice(0, max);
}
