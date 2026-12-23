/**
 * Relecture des licences des sons libres déjà en base, chez l'hébergeur
 * d'origine (Wikimedia, ccMixter, archive.org ; Jamendo avec
 * JAMENDO_CLIENT_ID, Freesound avec FREESOUND_API_KEY).
 *
 *   pnpm exec tsx scripts/sounds-verify.mts            (affiche seulement)
 *   pnpm exec tsx scripts/sounds-verify.mts --apply    (enregistre)
 *
 * Résultat par son : SOURCE_VERIFIED (intégrable), OPENVERSE_ONLY /
 * UNVERIFIED (non vérifiable : retiré de la bibliothèque, préécoute
 * seulement) ou REJECTED (licence différente ou refusée à la source).
 * Un son BLOCKED (retiré à la main) n'est jamais modifié ici.
 * Les articles qui utilisent déjà un son ne changent pas.
 * Base distante refusée sans --prod-ok.
 */
import "dotenv/config";

import { prisma } from "../src/lib/prisma";
import { invalidateLibraryCache } from "../src/lib/sounds/library.server";
import { acceptLicense } from "../src/lib/sounds/license";
import { checkAtSource } from "../src/lib/sounds/verify.server";
import { parseProviderRef, refFromSourceKey } from "../src/lib/sounds/verify";

const args = process.argv.slice(2);
const apply = args.includes("--apply");

async function main() {
  const url = process.env.DATABASE_URL ?? "";
  if (!/localhost|127\.0\.0\.1/.test(url) && !args.includes("--prod-ok")) {
    throw new Error("Base distante : ajoute --prod-ok seulement avec l'accord du propriétaire");
  }
  const rows = await prisma.soundtrack.findMany({
    where: { source: "FREE", verification: { not: "BLOCKED" } },
    select: {
      id: true,
      title: true,
      artist: true,
      sourceKey: true,
      creditUrl: true,
      license: true,
      licenseUrl: true,
      verification: true,
      _count: { select: { products: true } },
    },
    orderBy: { createdAt: "asc" },
  });
  if (!rows.length) {
    console.log("Aucun son libre en base.");
    return;
  }
  const checks = await checkAtSource(
    rows.map((row) => {
      const stored = row.license ? acceptLicense({ code: row.license.replace(/^CC-/, "").replace(/-/g, " "), url: row.licenseUrl }) : null;
      return {
        ref: (row.sourceKey ? refFromSourceKey(row.sourceKey) : null) ?? parseProviderRef(row.creditUrl),
        landingUrl: row.creditUrl,
        expected: stored?.ok ? stored : null,
      };
    }),
    { budgetMs: 60_000 },
  );
  let usable = 0;
  for (const [i, row] of rows.entries()) {
    const check = checks[i]!;
    if (check.status === "SOURCE_VERIFIED") usable += 1;
    console.log(
      `${check.status.padEnd(15)} ${row.title.slice(0, 32).padEnd(32)} ${String(row.license ?? "-").padEnd(10)} ` +
        `${row._count.products} article(s)${check.reason ? ` — ${check.reason}` : ""}`,
    );
    if (!apply) continue;
    await prisma.soundtrack.update({
      where: { id: row.id },
      data: {
        verification: check.status,
        verifiedAt: check.checkedAt,
        ...(check.creatorUrl ? { creatorUrl: check.creatorUrl } : {}),
        ...(check.license && check.status === "SOURCE_VERIFIED"
          ? { licenseVersion: /(\d\.\d)$/.exec(check.license.code)?.[1] ?? null }
          : {}),
      },
    });
  }
  console.log(
    `\n${usable}/${rows.length} son(s) confirmé(s) à la source.` +
      (apply ? " Enregistré." : " Rien n'est enregistré (ajoute --apply)."),
  );
  if (apply) invalidateLibraryCache();
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
