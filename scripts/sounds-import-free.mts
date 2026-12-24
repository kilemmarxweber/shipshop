/**
 * Import des sons libres vérifiés dans la bibliothèque (CC0 / CC BY).
 * À lancer à la main, jamais pendant une publication.
 *
 *   1. Chercher (rien n'est écrit en base) :
 *      pnpm exec tsx scripts/sounds-import-free.mts --search --out sons.json
 *      → liste à relire : passer "approve": true sur les sons retenus.
 *   2. Importer les sons approuvés :
 *      pnpm exec tsx scripts/sounds-import-free.mts --apply sons.json
 *      (un son déjà importé n'est pas retéléchargé, sauf avec --force)
 *
 * Refus automatiques : licences NC / ND / SA, artistes très connus (droits
 * douteux), sons trop courts, silencieux ou saturés.
 * Base distante refusée sans --prod-ok (accord requis avant tout import en
 * production).
 */
import "dotenv/config";
import { readFile, writeFile } from "fs/promises";
import path from "path";
import { fileURLToPath } from "url";

import { prisma } from "../src/lib/prisma";
import { downloadSource } from "../src/lib/sounds/audio.server";
import { GENRE_LABELS, guessGenre, type SoundGenre } from "../src/lib/sounds/genres";
import { acceptLicense } from "../src/lib/sounds/license";
import { saveLibrarySound } from "../src/lib/sounds/library.server";
import {
  famousArtistIn,
  searchArchive,
  searchOpenverse,
  type SoundCandidate,
} from "../src/lib/sounds/sources.server";

const args = process.argv.slice(2);
const flag = (name: string) => args.includes(name);
const value = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};

const here = path.dirname(fileURLToPath(import.meta.url));

/** Requêtes par genre (Openverse puis archive.org). */
const QUERIES: { genre: SoundGenre; openverse: string[]; archive: string }[] = [
  { genre: "afrobeats", openverse: ["afrobeat", "afro pop", "african pop"], archive: "afrobeat OR afrobeats OR afropop" },
  { genre: "amapiano", openverse: ["amapiano", "log drum"], archive: "amapiano" },
  { genre: "rnb", openverse: ["rnb", "soul", "neo soul"], archive: "rnb OR soul OR \"rhythm and blues\"" },
  { genre: "rumba", openverse: ["rumba", "soukous", "congolese"], archive: "rumba OR soukous OR ndombolo" },
  { genre: "highlife", openverse: ["highlife", "makossa"], archive: "highlife OR makossa OR \"coupe decale\"" },
  { genre: "dancehall", openverse: ["dancehall", "reggae"], archive: "dancehall OR zouk OR kizomba" },
  { genre: "afro-house", openverse: ["afro house", "deep house"], archive: "\"afro house\" OR afrohouse" },
  { genre: "hiphop", openverse: ["hip hop instrumental", "trap beat"], archive: "\"hip hop instrumental\"" },
  { genre: "chill", openverse: ["lounge", "chillout", "lofi"], archive: "lounge OR chillout" },
];

type ReviewRow = {
  approve: boolean;
  sourceKey: string;
  title: string;
  artist: string;
  genre: SoundGenre | null;
  genreLabel: string;
  license: string;
  licenseUrl: string;
  creditUrl: string;
  audioUrl: string;
  provider: string;
  durationSec: number | null;
};

function toRow(hit: SoundCandidate, genre: SoundGenre | null): ReviewRow {
  const finalGenre = hit.genre ?? genre;
  return {
    approve: false,
    sourceKey: hit.sourceKey,
    title: hit.title,
    artist: hit.artist,
    genre: finalGenre,
    genreLabel: finalGenre ? GENRE_LABELS[finalGenre] : "?",
    license: hit.license.code,
    licenseUrl: hit.license.url,
    creditUrl: hit.creditUrl,
    audioUrl: hit.audioUrl,
    provider: hit.provider,
    durationSec: hit.durationMs ? Math.round(hit.durationMs / 1000) : null,
  };
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function search() {
  const rows = new Map<string, ReviewRow>();
  const refusedCount = new Map<string, number>();
  const token = process.env.OPENVERSE_TOKEN?.trim() || undefined;

  // Morceaux déjà repérés pour la boutique de démo (Jamendo via Openverse).
  const seeds = JSON.parse(
    await readFile(path.join(here, "seedshop-music.json"), "utf8"),
  ) as {
    key: string;
    title: string;
    artist: string;
    mood: string;
    license: string;
    licenseUrl: string;
    sourceUrl: string;
    downloadUrl: string;
    durationSec: number;
  }[];
  for (const seed of seeds) {
    const license = acceptLicense({ code: seed.license, url: seed.licenseUrl });
    if (!license.ok) {
      refusedCount.set(license.reason, (refusedCount.get(license.reason) ?? 0) + 1);
      continue;
    }
    const trackId = /track\/(\d+)/.exec(seed.sourceUrl)?.[1] ?? seed.key;
    rows.set(`jamendo:${trackId}`, {
      approve: false,
      sourceKey: `jamendo:${trackId}`,
      title: seed.title,
      artist: seed.artist,
      genre: guessGenre(`${seed.mood} ${seed.title}`),
      genreLabel: GENRE_LABELS[guessGenre(`${seed.mood} ${seed.title}`) ?? "afrobeats"],
      license: license.code,
      licenseUrl: license.url,
      creditUrl: seed.sourceUrl,
      audioUrl: seed.downloadUrl,
      provider: "jamendo",
      durationSec: seed.durationSec,
    });
  }

  for (const query of QUERIES) {
    for (const q of query.openverse) {
      try {
        const found = await searchOpenverse(q, { pageSize: 20, token });
        for (const hit of found.accepted) {
          if (!rows.has(hit.sourceKey)) rows.set(hit.sourceKey, toRow(hit, query.genre));
        }
        for (const refused of found.refused) {
          refusedCount.set(refused.reason, (refusedCount.get(refused.reason) ?? 0) + 1);
        }
      } catch (error) {
        console.warn(`Openverse « ${q} » :`, error instanceof Error ? error.message : error);
      }
      await sleep(token ? 400 : 4_000);
    }
    try {
      const found = await searchArchive(query.archive, { rows: 500, maxItems: 15 });
      for (const hit of found.accepted) {
        if (!rows.has(hit.sourceKey)) rows.set(hit.sourceKey, toRow(hit, query.genre));
      }
      for (const refused of found.refused) {
        refusedCount.set(refused.reason, (refusedCount.get(refused.reason) ?? 0) + 1);
      }
    } catch (error) {
      console.warn(`archive.org « ${query.archive} » :`, error instanceof Error ? error.message : error);
    }
  }

  // Déjà dans la bibliothèque : inutile de les proposer à nouveau.
  const known = new Set(
    (
      await prisma.soundtrack.findMany({
        where: { sourceKey: { in: [...rows.keys()] } },
        select: { sourceKey: true },
      })
    ).map((row) => row.sourceKey),
  );
  const list = [...rows.values()].filter((row) => !known.has(row.sourceKey));
  const out = value("--out") ?? "sons-libres.json";
  await writeFile(out, JSON.stringify(list, null, 2));

  const byGenre = new Map<string, number>();
  for (const row of list) byGenre.set(row.genreLabel, (byGenre.get(row.genreLabel) ?? 0) + 1);
  console.log(`${list.length} sons candidats écrits dans ${out}`);
  console.log("Par genre :", Object.fromEntries(byGenre));
  console.log("Refusés :", Object.fromEntries(refusedCount));
  console.log('Relis la liste et passe "approve": true sur les sons retenus, puis --apply.');
}

async function apply(file: string) {
  const list = JSON.parse(await readFile(file, "utf8")) as ReviewRow[];
  const chosen = list.filter((row) => row.approve === true);
  console.log(`${chosen.length} sons approuvés sur ${list.length}`);
  let ok = 0;
  for (const row of chosen) {
    // Relecture de la licence : le fichier a pu être modifié à la main.
    const license = acceptLicense({ code: row.license, url: row.licenseUrl });
    if (!license.ok || famousArtistIn(row.title, row.artist)) {
      console.log(`✗ ${row.title} — refusé (${license.ok ? "artiste connu" : license.reason})`);
      continue;
    }
    const genre = row.genre ?? guessGenre(`${row.genreLabel} ${row.title}`);
    const existing = await prisma.soundtrack.findUnique({
      where: { sourceKey: row.sourceKey },
      select: { id: true },
    });
    if (existing && !flag("--force")) {
      // Déjà importé : seules les infos (titre, artiste, genre) sont mises à jour.
      await prisma.soundtrack.update({
        where: { id: existing.id },
        data: { title: row.title.slice(0, 80), artist: row.artist.slice(0, 60), genre },
      });
      console.log(`= ${row.title} — déjà dans la bibliothèque`);
      ok += 1;
      continue;
    }
    try {
      const buffer = await downloadSource(row.audioUrl);
      const { row: saved, prepared } = await saveLibrarySound(buffer, {
        source: "FREE",
        sourceKey: row.sourceKey,
        title: row.title,
        artist: row.artist,
        genre,
        license: license.code,
        licenseUrl: license.url,
        creditUrl: row.creditUrl,
      });
      ok += 1;
      console.log(
        `✓ ${saved.title} — ${saved.artist} · ${saved.genre ?? "?"} · ${prepared.bpm ?? "?"} BPM · refrain à ${Math.round(prepared.sourceHookMs / 1000)} s`,
      );
    } catch (error) {
      console.log(`✗ ${row.title} — ${error instanceof Error ? error.message : error}`);
    }
  }
  console.log(`${ok} sons importés.`);
}

async function main() {
  const url = process.env.DATABASE_URL ?? "";
  if (!/localhost|127\.0\.0\.1/.test(url) && !flag("--prod-ok")) {
    throw new Error("Base distante : ajoute --prod-ok seulement avec l'accord du propriétaire");
  }
  if (flag("--search")) await search();
  else if (value("--apply")) await apply(value("--apply")!);
  else console.log("Usage : --search [--out fichier.json] | --apply fichier.json");
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
