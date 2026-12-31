/**
 * Recherche intelligente de sons — tests purs.
 *   node --import tsx src/lib/sounds/match.test.ts
 */
import { strict as assert } from "node:assert";
import {
  editDistance,
  isInstrumental,
  normalize,
  openverseQueries,
  parseSoundQuery,
  rankByQuery,
  scoreSound,
  synonymsOf,
  type SoundDoc,
} from "./match";

const LIBRARY: (SoundDoc & { id: string })[] = [
  { id: "gombe", title: "Soleil de Gombe", artist: "Kuetu Shop Studio", genre: "rumba", moods: ["chaleureux"] },
  { id: "matonge", title: "Nuit à Matongé", artist: "Kuetu Shop Studio", genre: "afrobeats", moods: ["festif"] },
  { id: "velours", title: "Velours", artist: "Kalia", genre: "rnb", moods: ["doux", "romantique"] },
  { id: "beat", title: "Kinshasa Beat (Instrumental)", artist: "Mokili", genre: "hiphop", moods: ["urbain"] },
  { id: "piano", title: "Piano du soir", artist: "Lounge Trio", album: "Lumières de Kin", genre: "chill", moods: ["calme"] },
  { id: "coupe", title: "Abidjan Go", artist: "DJ Plateau", genre: "coupe-decale", moods: ["energique"] },
];
const ids = (query: string, opts?: { instrumental?: boolean }) =>
  rankByQuery(LIBRARY, (t) => t, parseSoundQuery(query, opts)).map((t) => t.id);

// ---------- Texte ----------

assert.equal(normalize("Nuit à Matongé !"), "nuit a matonge");
assert.equal(normalize("R&B / Hip-Hop / lo-fi"), "rnb hiphop lofi");
assert.equal(normalize("Coupé-Décalé"), "coupedecale");
assert.equal(normalize("sans voix"), "instrumental");
assert.equal(editDistance("rumab", "rumba", 1), 1); // lettres inversées = 1 faute
assert.equal(editDistance("ndombollo", "ndombolo", 2), 1);
assert.equal(editDistance("zouk", "rock", 1), 2);

// ---------- Requête ----------

const q = parseSoundQuery("Musique de rumba instrumentale");
assert.deepEqual(q.terms, ["rumba"]);
assert.equal(q.instrumental, true);
assert.equal(parseSoundQuery("rumba").instrumental, false);
assert.equal(parseSoundQuery("rumba", { instrumental: true }).instrumental, true);
assert.equal(parseSoundQuery("son sans voix").instrumental, true);
assert.deepEqual(parseSoundQuery("gombe gombe soleil").terms, ["gombe", "soleil"]);

// ---------- Bibliothèque ----------

// Accents et majuscules ignorés, mot partiel.
assert.deepEqual(ids("matonge"), ["matonge"]);
assert.deepEqual(ids("MATON"), ["matonge"]);
assert.deepEqual(ids("gom"), ["gombe"]);
// Fautes de frappe.
assert.deepEqual(ids("velour"), ["velours"]);
assert.deepEqual(ids("rumab"), ["gombe"]);
// Mots dans n'importe quel ordre.
assert.deepEqual(ids("gombe soleil"), ["gombe"]);
// Synonymes de style : soukous / ndombolo → rumba ; « coupé décalé » écrit autrement.
assert.deepEqual(ids("soukous"), ["gombe"]);
assert.deepEqual(ids("ndombolo"), ["gombe"]);
assert.deepEqual(ids("coupe decale"), ["coupe"]);
assert.deepEqual(ids("zouglou"), ["coupe"]);
// Ambiance : « love » trouve romantique, « relax » trouve calme / chill.
assert.deepEqual(ids("love"), ["velours"]);
assert.deepEqual(ids("relax"), ["piano"]);
// Album.
assert.deepEqual(ids("lumieres kin"), ["piano"]);
// Artiste.
assert.deepEqual(ids("plateau"), ["coupe"]);
// Instrumental : filtre (seul ou avec un style).
assert.deepEqual(ids("instrumental"), ["beat"]);
assert.deepEqual(ids("hip hop beat"), ["beat"]);
assert.deepEqual(ids("rumba", { instrumental: true }), []);
// Titre exact avant le genre : « kinshasa » vise le titre « Kinshasa Beat ».
assert.equal(ids("kinshasa")[0], "beat");
// Rien d'inventé : mot sans rapport = aucun résultat.
assert.deepEqual(ids("xylophone"), []);
// Plusieurs mots : au moins la moitié doit être trouvée, le plus complet d'abord.
assert.deepEqual(ids("rumba chaleureux"), ["gombe"]);
assert.equal(ids("velours trompette")[0], "velours");

// Titre (poids 3) avant tag (poids 1) pour le même mot.
const byTitle = scoreSound(parseSoundQuery("soleil"), { title: "Soleil", tags: [] });
const byTag = scoreSound(parseSoundQuery("soleil"), { title: "Autre", tags: ["soleil"] });
assert.ok(byTitle.score > byTag.score);

// Résultats en ligne (non stricts) : rien n'est retiré, seul l'ordre change.
const online = [
  { title: "Morning", tags: ["calm"] },
  { title: "Rumba Lokole", tags: ["instrumental"] },
];
assert.deepEqual(
  rankByQuery(online, (t) => t, parseSoundQuery("rumba instrumental"), { strict: false }).map((t) => t.title),
  ["Rumba Lokole", "Morning"],
);

// ---------- Instrumental ----------

assert.equal(isInstrumental({ title: "Kin Beat 01" }), true);
// « Afro beat » est un genre (afrobeat), pas un instrumental.
assert.equal(isInstrumental({ title: "Afro Beat 01" }), false);
assert.equal(isInstrumental({ title: "Chanson", tags: ["no vocals"] }), true);
assert.equal(isInstrumental({ title: "Velours", moods: ["doux"] }), false);

// ---------- Synonymes ----------

assert.ok(synonymsOf("rumba")?.has("soukous"));
assert.ok(synonymsOf("soukou")?.has("rumba")); // début de mot
assert.ok(synonymsOf("ndombolo")?.has("rumba"));
assert.equal(synonymsOf("xylophone"), null);

// ---------- Requêtes Openverse ----------
// Openverse ne comprend aucun opérateur et exige tous les mots : requêtes simples.

assert.deepEqual(openverseQueries(parseSoundQuery("jazz")), ["jazz"]);
// Synonyme : le style principal en plus (« soukous » a 0 son libre, « rumba » en a).
assert.deepEqual(openverseQueries(parseSoundQuery("soukous")), ["soukous", "rumba"]);
assert.deepEqual(openverseQueries(parseSoundQuery("rumba")), ["rumba"]);
// Faute ou mot incomplet : corrigé / complété.
assert.deepEqual(openverseQueries(parseSoundQuery("rumab")), ["rumab", "rumba"]);
assert.deepEqual(openverseQueries(parseSoundQuery("soukou")), ["soukou", "soukous", "rumba"]);
// Instrumental : ajouté à chaque requête.
assert.deepEqual(openverseQueries(parseSoundQuery("rumba sans voix")), ["rumba instrumental"]);
assert.deepEqual(openverseQueries(parseSoundQuery("soukous", { instrumental: true })), [
  "soukous instrumental",
  "rumba instrumental",
]);
// Mots composés : réécrits en clair.
assert.deepEqual(openverseQueries(parseSoundQuery("Coupé-Décalé")), ["coupe decale"]);
assert.deepEqual(openverseQueries(parseSoundQuery("rap")), ["rap", "hip hop"]);
// Ambiances en français : aussi envoyées en anglais (catalogue surtout anglophone).
assert.deepEqual(openverseQueries(parseSoundQuery("piano doux")), ["piano doux", "piano soft"]);
assert.deepEqual(openverseQueries(parseSoundQuery("festif")), ["festif", "party"]);
assert.deepEqual(openverseQueries(parseSoundQuery("afrobeats")), ["afrobeats", "afrobeat"]);
// Mot inconnu (titre, artiste) : envoyé tel quel, rien d'inventé.
assert.deepEqual(openverseQueries(parseSoundQuery("matonge")), ["matonge"]);
assert.deepEqual(openverseQueries(parseSoundQuery("musique")), []);
// Jamais plus de 3 requêtes.
assert.ok(openverseQueries(parseSoundQuery("soukou zouk")).length <= 3);

console.log("match.test.ts : OK");
