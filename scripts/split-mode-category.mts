/**
 * Range les anciens articles « Mode » dans Vêtements, Chaussures, Sacs & bijoux
 * ou Beauté, d'après leur titre. Sans cette commande, rien ne casse : ils
 * restent trouvés avec le filtre « Vêtements ».
 *
 *   node --import tsx scripts/split-mode-category.mts           montre, sans rien changer
 *   node --import tsx scripts/split-mode-category.mts --apply   enregistre
 */
import "dotenv/config";
import { LEGACY_FASHION, splitFashion } from "../src/lib/categories";
import { prisma } from "../src/lib/prisma";

const apply = process.argv.includes("--apply");
const rows = await prisma.product.findMany({
  where: { category: LEGACY_FASHION },
  select: { id: true, title: true },
});
const groups = new Map<string, { id: string; title: string }[]>();
for (const row of rows) {
  const category = splitFashion(row.title);
  groups.set(category, [...(groups.get(category) ?? []), row]);
}
console.log(`${rows.length} articles « ${LEGACY_FASHION} »`);
for (const [category, list] of groups) {
  console.log(`  ${category} : ${list.length} (ex. ${[...new Set(list.map((r) => r.title))].slice(0, 3).join(" ; ")})`);
  if (!apply) continue;
  for (let i = 0; i < list.length; i += 500) {
    await prisma.product.updateMany({
      // Un vendeur a pu changer la catégorie entre-temps : son choix reste.
      where: { id: { in: list.slice(i, i + 500).map((r) => r.id) }, category: LEGACY_FASHION },
      data: { category },
    });
  }
}
console.log(apply ? "Enregistré." : "Rien n'a été changé. Ajoutez --apply pour enregistrer.");
await prisma.$disconnect();
