/**
 * Retrait d'un son (licence invalide, réclamation d'un ayant droit).
 *
 *   pnpm exec tsx scripts/sounds-block.mts <id ou sourceKey> --reason "réclamation de l'artiste"
 *   pnpm exec tsx scripts/sounds-block.mts <id ou sourceKey> --reason "…" --apply
 *
 * Effets (avec --apply) :
 * - le son est désactivé (BLOCKED, raison et date gardées) : plus proposé,
 *   plus importable, plus mixable ;
 * - chaque vidéo mixée avec ce son revient à sa vidéo d'origine (jamais
 *   supprimée) ; les mixages passent en REVERTED ;
 * - les articles qui l'utilisaient n'ont plus de son (lecture sans musique).
 * Sans --apply : affiche seulement ce qui serait fait.
 * Base distante refusée sans --prod-ok.
 */
import "dotenv/config";

import { prisma } from "../src/lib/prisma";
import { invalidateLibraryCache } from "../src/lib/sounds/library.server";
import { revertMixesForSoundtrack } from "../src/lib/video-mix/jobs.server";

const args = process.argv.slice(2);
const apply = args.includes("--apply");
const value = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};

async function main() {
  const url = process.env.DATABASE_URL ?? "";
  if (!/localhost|127\.0\.0\.1/.test(url) && !args.includes("--prod-ok")) {
    throw new Error("Base distante : ajoute --prod-ok seulement avec l'accord du propriétaire");
  }
  const target = args.find((arg) => !arg.startsWith("--") && arg !== value("--reason"));
  const reason = value("--reason")?.trim().slice(0, 300);
  if (!target || !reason) {
    throw new Error('Usage : sounds-block.mts <id ou sourceKey> --reason "raison" [--apply]');
  }
  const rows = await prisma.soundtrack.findMany({
    where: { OR: [{ id: target }, { sourceKey: target }, { sourceKey: `${target}#full` }] },
    select: { id: true, title: true, artist: true, sourceKey: true, verification: true },
  });
  if (!rows.length) throw new Error("Son introuvable");
  for (const row of rows) {
    const products = await prisma.product.count({ where: { soundtrackId: row.id } });
    const mixes = await prisma.videoMix.count({
      where: { soundtrackId: row.id, status: { in: ["QUEUED", "RUNNING", "DONE"] } },
    });
    console.log(
      `${row.title} — ${row.artist} (${row.sourceKey ?? row.id}) : ${products} article(s), ${mixes} vidéo(s) mixée(s)`,
    );
    if (!apply) continue;
    await prisma.soundtrack.update({
      where: { id: row.id },
      data: { isActive: false, verification: "BLOCKED", blockedAt: new Date(), blockedReason: reason },
    });
    const reverted = await revertMixesForSoundtrack(row.id);
    const cleared = await prisma.product.updateMany({
      where: { soundtrackId: row.id },
      data: { soundtrackId: null, soundtrackStartMs: 0 },
    });
    console.log(`  → bloqué ; ${reverted} article(s) revenu(s) à la vidéo d'origine ; ${cleared.count} article(s) sans son`);
  }
  if (apply) invalidateLibraryCache();
  else console.log("\nRien n'est modifié (ajoute --apply).");
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
