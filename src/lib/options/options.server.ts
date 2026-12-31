import type { Prisma } from "@/generated/prisma/client";
import type { OptionGroupRow, StoredOptionGroup } from "@/lib/options/options";

type Db = Pick<Prisma.TransactionClient, "productOptionGroup" | "productOption">;

/** Groupes d'un article, dans l'ordre choisi par le vendeur. */
export const OPTION_GROUPS_INCLUDE = {
  orderBy: { position: "asc" as const },
  select: {
    id: true,
    name: true,
    required: true,
    minSelect: true,
    maxSelect: true,
    position: true,
    options: {
      orderBy: { position: "asc" as const },
      select: { id: true, name: true, priceCents: true, isAvailable: true, position: true },
    },
  },
} satisfies Prisma.Product$optionGroupsArgs;

export async function loadOptionGroups(db: Pick<Db, "productOptionGroup">, productId: string): Promise<StoredOptionGroup[]> {
  return db.productOptionGroup.findMany({ where: { productId }, ...OPTION_GROUPS_INCLUDE });
}

/**
 * Remplace les groupes d'un article. Un groupe ou une option envoyé avec son
 * identifiant est mis à jour (les paniers qui le citent restent valables) ;
 * le reste est créé, ce qui manque est supprimé. Un identifiant d'un autre
 * article est ignoré : la ligne est créée comme neuve.
 */
export async function writeOptionGroups(tx: Db, productId: string, rows: OptionGroupRow[]) {
  const stored = await loadOptionGroups(tx, productId);
  const storedGroups = new Map(stored.map((group) => [group.id, group]));
  const keptGroups = new Set(rows.map((row) => row.id).filter((id): id is string => Boolean(id && storedGroups.has(id))));

  const dropped = stored.filter((group) => !keptGroups.has(group.id)).map((group) => group.id);
  if (dropped.length) await tx.productOptionGroup.deleteMany({ where: { id: { in: dropped }, productId } });

  for (const row of rows) {
    const fields = {
      name: row.name,
      required: row.required,
      minSelect: row.minSelect,
      maxSelect: row.maxSelect,
      position: row.position,
    };
    const existing = row.id ? storedGroups.get(row.id) : undefined;
    if (!existing) {
      await tx.productOptionGroup.create({
        data: {
          productId,
          ...fields,
          options: {
            create: row.options.map((option) => ({
              name: option.name,
              priceCents: option.priceCents,
              isAvailable: option.isAvailable,
              position: option.position,
            })),
          },
        },
      });
      continue;
    }
    await tx.productOptionGroup.update({ where: { id: existing.id }, data: fields });
    const storedOptions = new Set(existing.options.map((option) => option.id));
    const keptOptions = new Set(
      row.options.map((option) => option.id).filter((id): id is string => Boolean(id && storedOptions.has(id))),
    );
    const gone = existing.options.filter((option) => !keptOptions.has(option.id)).map((option) => option.id);
    if (gone.length) await tx.productOption.deleteMany({ where: { id: { in: gone }, groupId: existing.id } });
    for (const option of row.options) {
      const data = {
        name: option.name,
        priceCents: option.priceCents,
        isAvailable: option.isAvailable,
        position: option.position,
      };
      if (option.id && keptOptions.has(option.id)) {
        await tx.productOption.update({ where: { id: option.id }, data });
      } else {
        await tx.productOption.create({ data: { groupId: existing.id, ...data } });
      }
    }
  }
}

/** Création d'article : les groupes en une seule écriture imbriquée. */
export function optionGroupsCreate(rows: OptionGroupRow[]) {
  return {
    create: rows.map((row) => ({
      name: row.name,
      required: row.required,
      minSelect: row.minSelect,
      maxSelect: row.maxSelect,
      position: row.position,
      options: {
        create: row.options.map((option) => ({
          name: option.name,
          priceCents: option.priceCents,
          isAvailable: option.isAvailable,
          position: option.position,
        })),
      },
    })),
  };
}
