import { strict as assert } from "node:assert";
import {
  estimateBpm,
  findHookMs,
  levelsOf,
  qualityProblem,
  secondLevels,
  type Pcm,
} from "./analysis";
import { guessGenre, intentForCategory } from "./genres";
import { acceptLicense, creditLine, needsCredit } from "./license";
import { pickSound, rankSounds, type PickableTrack } from "./pick";

// ---------- Licences ----------

assert.deepEqual(acceptLicense({ code: "cc0" }), {
  ok: true,
  code: "CC0-1.0",
  label: "CC0",
  url: "https://creativecommons.org/publicdomain/zero/1.0/",
});
assert.equal(acceptLicense({ code: "by", version: "3.0" }).ok, true);
assert.equal((acceptLicense({ code: "by", version: "3.0" }) as { code: string }).code, "CC-BY-3.0");
assert.equal(
  (acceptLicense({ url: "http://creativecommons.org/licenses/by/4.0/" }) as { code: string }).code,
  "CC-BY-4.0",
);
assert.equal((acceptLicense({ code: "CC BY 3.0" }) as { label: string }).label, "CC BY 3.0");
// Marque du domaine public : refusée (souvent posée à tort).
assert.equal(acceptLicense({ code: "pdm" }).ok, false);
assert.equal(acceptLicense({ url: "http://creativecommons.org/publicdomain/mark/1.0/" }).ok, false);
assert.equal(acceptLicense({ url: "https://creativecommons.org/publicdomain/zero/1.0/" }).ok, true);
// Refusées : pas de commerce, pas de modification, licence virale, inconnue.
for (const refused of [
  { code: "by-nc", version: "3.0" },
  { code: "by-nd", version: "3.0" },
  { code: "by-sa", version: "3.0" },
  { code: "by-nc-sa" },
  { code: "CC BY-SA 2.5" },
  { url: "https://creativecommons.org/licenses/by-nc-nd/4.0/" },
  { url: "https://creativecommons.org/licenses/by-sa/3.0/" },
  { code: "sampling+" },
  { code: "" },
  { code: "all rights reserved" },
]) {
  assert.equal(acceptLicense(refused).ok, false, JSON.stringify(refused));
}
assert.equal(needsCredit("CC-BY-3.0"), true);
assert.equal(needsCredit("CC0-1.0"), false);
assert.equal(needsCredit(null), false);
assert.equal(
  creditLine({ title: "Afro happy", artist: "Thomas", license: "CC-BY-3.0" }),
  "Afro happy — Thomas · CC BY 3.0",
);
assert.equal(creditLine({ title: "X", artist: "Y", license: "CC0-1.0" }), null);

// ---------- Genres ----------

assert.equal(guessGenre("Amapiano log drum groove"), "amapiano");
assert.equal(guessGenre("afro pop naija vibes"), "afrobeats");
assert.equal(guessGenre("Rumba congolaise sebene"), "rumba");
assert.equal(guessGenre("R&B slow jam"), "rnb");
assert.equal(guessGenre("coupé décalé"), "coupe-decale");
assert.equal(guessGenre("ambient lounge"), "chill");
assert.equal(guessGenre("piano solo"), null);
assert.equal(intentForCategory("Mode").energy, 3);
assert.equal(intentForCategory("Beauté").genres[0], "rnb");
assert.equal(intentForCategory("Inconnue").genres[0], "afrobeats");

// ---------- Choix du son ----------

const tracks: PickableTrack[] = [
  { key: "rnb-1", genre: "rnb", moods: ["doux"], energy: 1, uses: 2 },
  { key: "afro-1", genre: "afrobeats", moods: ["festif"], energy: 3, uses: 40 },
  { key: "amapiano-1", genre: "amapiano", moods: ["festif"], energy: 3, uses: 3 },
  { key: "chill-1", genre: "chill", moods: ["calme"], energy: 1, uses: 0 },
];
const mode = { intent: intentForCategory("Mode") };
const beaute = { intent: intentForCategory("Beauté") };
assert.equal(rankSounds(tracks, mode)[0]!.key, "afro-1");
assert.equal(rankSounds(tracks, beaute)[0]!.key, "rnb-1");
// Déjà posé récemment : écarté au profit d'un autre son adapté.
assert.notEqual(
  pickSound(tracks, { ...mode, recent: ["afro-1"], random: () => 0 })!.key,
  "afro-1",
);
// Un son déjà sur le téléphone passe devant à égalité.
assert.equal(
  rankSounds(
    [
      { key: "a", genre: "rnb", energy: 1 },
      { key: "b", genre: "rnb", energy: 1, cached: true },
    ],
    beaute,
  )[0]!.key,
  "b",
);
// Tirage parmi les mieux adaptés seulement, jamais le moins adapté.
for (let i = 0; i < 20; i += 1) {
  const roll = i / 20;
  const picked = pickSound(
    [...tracks, { key: "z", genre: "cinematic", energy: 1 }],
    { ...mode, random: () => roll },
  );
  assert.notEqual(picked!.key, "z");
}
assert.equal(pickSound([], mode), null);
// Son déjà posé exclu : un nouvel import change vraiment de son.
for (let i = 0; i < 20; i += 1) {
  const roll = i / 20;
  assert.notEqual(pickSound(tracks, { ...mode, exclude: ["afro-1"], random: () => roll })!.key, "afro-1");
}
// Un seul son : gardé même s'il est exclu (rien d'autre à proposer).
assert.equal(pickSound([tracks[0]!], { ...mode, exclude: ["rnb-1"] })!.key, "rnb-1");
// Variété : sur tout le tirage, chacun des 4 sons sort au moins une fois.
{
  const seen = new Set<string>();
  for (let i = 0; i < 40; i += 1) {
    const roll = i / 40;
    seen.add(pickSound(tracks, { ...mode, random: () => roll })!.key);
  }
  assert.equal(seen.size, 4);
}

// ---------- Tempo ----------

/** Piste de clics : courtes rafales de bruit à `bpm`, sur fond léger. */
function clickTrack(bpm: number, seconds: number, rate = 11025): Pcm {
  const samples = new Float32Array(seconds * rate);
  let seed = 7;
  const noise = () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed / 0x7fffffff - 0.5;
  };
  for (let i = 0; i < samples.length; i += 1) samples[i] = noise() * 0.01;
  const period = (60 / bpm) * rate;
  for (let beat = 0; beat * period < samples.length; beat += 1) {
    const start = Math.round(beat * period);
    const accent = beat % 4 === 0 ? 0.9 : 0.6;
    for (let i = 0; i < 220 && start + i < samples.length; i += 1) {
      samples[start + i] = noise() * accent * Math.exp(-i / 60);
    }
  }
  return { samples, sampleRate: rate };
}

for (const bpm of [96, 105, 120, 128]) {
  const found = estimateBpm(clickTrack(bpm, 30));
  assert.ok(found !== null && Math.abs(found - bpm) <= 2, `tempo ${bpm} : ${found}`);
}
// Bruit sans pulsation : pas de tempo inventé.
const flat = new Float32Array(11025 * 20).fill(0);
assert.equal(estimateBpm({ samples: flat, sampleRate: 11025 }), null);

// ---------- Refrain et niveaux ----------

// 150 s : intro calme, partie forte de 40 à 100 s.
const levels = Array.from({ length: 150 }, (_, s) => (s >= 40 && s < 100 ? -12 : -30));
const hook = findHookMs(levels, 60);
assert.ok(hook >= 38_000 && hook <= 42_000, `refrain ${hook}`);
// Calé sur une mesure à 120 BPM (2 s).
assert.equal(findHookMs(levels, 60, 120) % 2000, 0);
// Son court : pris depuis le début.
assert.equal(findHookMs(Array(61).fill(-20), 60), 0);

const loud = clickTrack(120, 50);
assert.equal(qualityProblem(loud), null);
assert.equal(qualityProblem(clickTrack(120, 20)), "trop court (20 s)");
assert.equal(qualityProblem({ samples: new Float32Array(11025 * 50), sampleRate: 11025 }), "presque silencieux");
assert.ok(levelsOf(loud).peakDb < 0);
// Master fort (pics isolés au plafond) : accepté. Plateaux écrêtés : refusé.
{
  const rate = 11025;
  const hot = new Float32Array(rate * 50);
  for (let i = 0; i < hot.length; i += 1) hot[i] = i % 7 === 0 ? 1 : Math.sin(i / 3) * 0.5;
  assert.equal(qualityProblem({ samples: hot, sampleRate: rate }), null);
  const flat = new Float32Array(rate * 50);
  for (let i = 0; i < flat.length; i += 1) flat[i] = Math.max(-1, Math.min(1, Math.sin(i / 40) * 3));
  assert.equal(qualityProblem({ samples: flat, sampleRate: rate }), "saturé");
}
assert.equal(secondLevels(loud).length, 50);

console.log("sounds.test : OK");
