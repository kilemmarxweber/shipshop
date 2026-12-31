/**
 * Le mot qui désigne un Business selon son type : « Chargement de ma
 * pharmacie… », « Chargement du restaurant… ».
 * Fichier identique dans l'application et dans le site.
 */
export type ShopKind = { id?: string | null; label?: string | null };

type Noun = { one: string; many: string; feminine: boolean };

const f = (one: string, many: string): Noun => ({ one, many, feminine: true });
const m = (one: string, many: string): Noun => ({ one, many, feminine: false });

/** Type inconnu (ancien Business sans type, réponse pas encore arrivée). */
const UNKNOWN = m("Business", "Business");

/** Les types fournis avec Kwetu Shop (migration business_types). */
const BY_ID: Record<string, Noun> = {
  boutique: f("boutique", "boutiques"),
  supermarche: m("supermarché", "supermarchés"),
  hypermarche: m("hypermarché", "hypermarchés"),
  vetements: m("magasin de vêtements", "magasins de vêtements"),
  chaussures: m("magasin de chaussures", "magasins de chaussures"),
  meubles: m("magasin de meubles", "magasins de meubles"),
  decoration: m("magasin de décoration", "magasins de décoration"),
  electronique: m("magasin d’électronique", "magasins d’électronique"),
  informatique: m("magasin informatique", "magasins informatiques"),
  electromenager: m("magasin d’électroménager", "magasins d’électroménager"),
  quincaillerie: f("quincaillerie", "quincailleries"),
  materiaux: m("magasin de matériaux", "magasins de matériaux"),
  cosmetique: f("boutique cosmétique", "boutiques cosmétiques"),
  librairie: f("librairie", "librairies"),
  papeterie: f("papeterie", "papeteries"),
  epicerie: f("épicerie", "épiceries"),
  sport: m("magasin de sport", "magasins de sport"),
  jouets: m("magasin de jouets", "magasins de jouets"),
  automobile: m("magasin automobile", "magasins automobiles"),
  accessoires: m("magasin d’accessoires", "magasins d’accessoires"),
  restaurant: m("restaurant", "restaurants"),
  "fast-food": m("fast-food", "fast-foods"),
  pizzeria: f("pizzeria", "pizzerias"),
  cafe: m("café", "cafés"),
  rotisserie: f("rôtisserie", "rôtisseries"),
  traiteur: m("service traiteur", "services traiteur"),
  boulangerie: f("boulangerie", "boulangeries"),
  patisserie: f("pâtisserie", "pâtisseries"),
  glacier: f("boutique de glaces", "boutiques de glaces"),
  boucherie: f("boucherie", "boucheries"),
  poissonnerie: f("poissonnerie", "poissonneries"),
  alimentaire: m("magasin alimentaire", "magasins alimentaires"),
  surgeles: m("magasin de surgelés", "magasins de surgelés"),
  boissons: m("dépôt de boissons", "dépôts de boissons"),
  pharmacie: f("pharmacie", "pharmacies"),
  parapharmacie: f("parapharmacie", "parapharmacies"),
  "materiel-medical": m("magasin de matériel médical", "magasins de matériel médical"),
  orthopedie: m("magasin orthopédique", "magasins orthopédiques"),
  "sante-autorisee": f("boutique santé", "boutiques santé"),
  hotel: f("boutique d’hôtel", "boutiques d’hôtel"),
  specialise: m("magasin spécialisé", "magasins spécialisés"),
  autre: m("commerce", "commerces"),
};

/** Premier mot d'un type ajouté par l'équipe : vrai = féminin. */
const HEADS: Record<string, boolean> = {
  agence: true,
  alimentation: true,
  atelier: false,
  bar: false,
  boutique: true,
  buvette: true,
  cabinet: false,
  cave: true,
  centre: false,
  clinique: true,
  commerce: false,
  dépôt: false,
  ferme: true,
  friperie: true,
  galerie: true,
  garage: false,
  hôtel: false,
  kiosque: false,
  laboratoire: false,
  magasin: false,
  maison: true,
  maquis: false,
  marché: false,
  point: false,
  pressing: false,
  restaurant: false,
  salon: false,
  service: false,
  station: true,
  studio: false,
  terrasse: true,
};

const own = <T>(map: Record<string, T>, key: string): T | undefined =>
  Object.prototype.hasOwnProperty.call(map, key) ? map[key] : undefined;

/** Type ajouté par l'équipe : son nom, si l'on sait l'accorder. */
function customNoun(label: string): Noun | null {
  const clean = label.replace(/\(.*?\)/g, "").trim();
  if (!clean) return null;
  const head = clean.split(/[\s&,/'’-]+/)[0]!.toLowerCase();
  // Les mots en « -erie » (fromagerie, bijouterie…) sont féminins.
  const feminine = own(HEADS, head) ?? (head.endsWith("erie") ? true : undefined);
  if (feminine === undefined) return null;
  return { one: clean.charAt(0).toLowerCase() + clean.slice(1), many: "", feminine };
}

export function shopNoun(kind?: ShopKind | null): Noun {
  return own(BY_ID, kind?.id ?? "") ?? (kind?.label ? customNoun(kind.label) : null) ?? UNKNOWN;
}

const VOWEL = /^[aàâeéèêëiîïoôöuùûüh]/i;

/** « ma pharmacie », « mon restaurant », « mon épicerie ». */
function mine({ one, feminine }: Noun) {
  return `${feminine && !VOWEL.test(one) ? "ma" : "mon"} ${one}`;
}

/** « de la pharmacie », « du restaurant », « de l’épicerie ». */
function ofThe({ one, feminine }: Noun) {
  if (VOWEL.test(one)) return `de l’${one}`;
  return feminine ? `de la ${one}` : `du ${one}`;
}

/** Mes Business en cours de chargement ; `kinds` : ce qu'on sait déjà d'eux. */
export function loadingMyShop(kinds: readonly (ShopKind | null)[] = []) {
  if (kinds.length <= 1) return `Chargement de ${mine(shopNoun(kinds[0]))}…`;
  const nouns = kinds.map((kind) => shopNoun(kind));
  const { one, many } = nouns[0]!;
  const same = many && nouns.every((noun) => noun.one === one);
  return `Chargement de mes ${same ? many : "Business"}…`;
}

/** Le Business de quelqu'un d'autre, vu par un visiteur. */
export function loadingShop(kind?: ShopKind | null) {
  return `Chargement ${ofShop(kind)}…`;
}

/** « de la pharmacie », « du restaurant », « du Business ». */
export function ofShop(kind?: ShopKind | null) {
  return ofThe(shopNoun(kind));
}

function the({ one, feminine }: Noun) {
  return VOWEL.test(one) ? `l’${one}` : `${feminine ? "la" : "le"} ${one}`;
}

function demonstrative({ one, feminine }: Noun) {
  return `${feminine ? "cette" : VOWEL.test(one) ? "cet" : "ce"} ${one}`;
}

/** « la pharmacie », « le restaurant », « l’épicerie ». */
export function theShop(kind?: ShopKind | null) {
  return the(shopNoun(kind));
}

/** « cette pharmacie », « ce restaurant », « cet hôtel ». */
export function thisShop(kind?: ShopKind | null) {
  return demonstrative(shopNoun(kind));
}

/** Titre de mes Business : « Ma pharmacie », « Mes restaurants », « Mes Business ». */
export function myShopsTitle(kinds: readonly (ShopKind | null)[] = []) {
  if (kinds.length === 1) {
    const [kind] = kinds;
    return capital(mine(shopNoun(kind)));
  }
  const nouns = kinds.map((kind) => shopNoun(kind));
  const same = nouns.length > 1 && nouns.every((noun) => noun.one === nouns[0]!.one);
  return `Mes ${same ? nouns[0]!.many || "Business" : "Business"}`;
}

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** Textes de confiance (affiche, bandeau, précommande), accordés au type de Business. */
export function trustWords(kind?: ShopKind | null) {
  // « Autre activité commerciale » n'est pas un type précis : « Business vérifié ».
  const noun = kind?.id === "autre" ? UNKNOWN : shopNoun(kind);
  const { one, feminine } = noun;
  const e = feminine ? "e" : "";
  const theOne = the(noun);
  const thisOne = demonstrative(noun);
  return {
    /** « PHARMACIE VÉRIFIÉE » */
    verified: `${one} vérifié${e}`.toUpperCase(),
    unverified: `${one} non vérifié${e}`.toUpperCase(),
    verifiedBy: `${one} vérifié${e} par Kwetu Shop`.toUpperCase(),
    onKwetu: `${one} sur Kwetu Shop`.toUpperCase(),
    /** « Restaurant vérifié » */
    verifiedShort: capital(`${one} vérifié${e}`),
    unverifiedShort: capital(`${one} non vérifié${e}`),
    unverifiedWarn: `${capital(thisOne)} n’a pas encore été vérifié${e} par Kwetu Shop. Restez prudent avant de payer.`,
    pitch: `Découvre ${theOne}, les prix et les nouveautés en vidéo.`,
    /** « La pharmacie « Chez Mado » est vérifiée » */
    named: (name: string) => `${capital(theOne)} « ${name} » est vérifié${e}`,
    /** « cette pharmacie vérifiée » : sans « à le » ni « de le » à contracter. */
    thisVerified: `${thisOne} vérifié${e}`,
    pronoun: feminine ? "elle" : "il",
  };
}
