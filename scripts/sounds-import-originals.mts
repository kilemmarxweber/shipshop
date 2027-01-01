/**
 * Import des créations Kuetu Shop (morceaux originaux générés avec une IA
 * musicale autorisée pour le commerce) dans la bibliothèque.
 *
 *   pnpm exec tsx scripts/sounds-import-originals.mts --dir C:\sons-shipshop
 *
 * Le dossier contient les fichiers audio et un `manifest.json` :
 *   [{ "file": "afro-01.mp3", "title": "Soleil de Gombe", "genre": "afrobeats",
 *      "moods": ["festif"], "energy": 3, "bpm": 104, "trendScore": 1 }]
 * Titres originaux uniquement : jamais le nom d'un artiste réel.
 * Base distante refusée sans --prod-ok.
 */
import "dotenv/config";
import { readFile } from "fs/promises";
import path from "path";

import { prisma } from "../src/lib/prisma";
import { isSoundGenre, isSoundMood, type SoundGenre } from "../src/lib/sounds/genres";
import { saveLibrarySound } from "../src/lib/sounds/library.server";
import { famousArtistIn } from "../src/lib/sounds/sources.server";

type ManifestRow = {
  file: string;
  title: string;
  genre: string;
  moods?: string[];
  energy?: number;
  bpm?: number;
  trendScore?: number;
};

const args = process.argv.slice(2);
const dirIndex = args.indexOf("--dir");
const dir = dirIndex >= 0 ? args[dirIndex + 1] : undefined;

function slug(text: string) {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 60);
}

async function main() {
  const url = process.env.DATABASE_URL ?? "";
  if (!/localhost|127\.0\.0\.1/.test(url) && !args.includes("--prod-ok")) {
    throw new Error("Base distante : ajoute --prod-ok seulement avec l'accord du propriétaire");
  }
  if (!dir) throw new Error("Usage : --dir <dossier avec manifest.json>");
  const manifest = JSON.parse(
    await readFile(path.join(dir, "manifest.json"), "utf8"),
  ) as ManifestRow[];
  let ok = 0;
  for (const row of manifest) {
    const name = path.basename(row.file);
    if (!isSoundGenre(row.genre)) {
      console.log(`✗ ${name} — genre inconnu « ${row.genre} »`);
      continue;
    }
    if (!row.title?.trim() || famousArtistIn(row.title)) {
      console.log(`✗ ${name} — titre manquant ou nom d'artiste réel`);
      continue;
    }
    try {
      const buffer = await readFile(path.join(dir, name));
      const { row: saved, prepared } = await saveLibrarySound(buffer, {
        source: "SHIPSHOP",
        sourceKey: `shipshop:${slug(name.replace(/\.[a-z0-9]+$/i, ""))}`,
        title: row.title.trim(),
        artist: "Kuetu Shop Studio",
        genre: row.genre as SoundGenre,
        moods: (row.moods ?? []).filter(isSoundMood),
        energy: row.energy && row.energy >= 1 && row.energy <= 3 ? row.energy : null,
        bpm: row.bpm ?? null,
        trendScore: Math.max(0, Math.min(2, row.trendScore ?? 0)),
      });
      ok += 1;
      console.log(`✓ ${saved.title} · ${saved.genre} · ${saved.bpm ?? prepared.bpm ?? "?"} BPM`);
    } catch (error) {
      console.log(`✗ ${name} — ${error instanceof Error ? error.message : error}`);
    }
  }
  console.log(`${ok} créations importées sur ${manifest.length}.`);
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
