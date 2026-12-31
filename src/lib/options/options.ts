/**
 * Options d'un article (phase 5) : groupes d'options au choix du client
 * (accompagnements, suppléments, cuisson, sauces…), chacune avec son prix.
 *
 * - Un groupe est obligatoire (au moins `minSelect` choix) ou facultatif.
 * - `maxSelect` limite le nombre de choix (1 = un seul, ex. la cuisson).
 * - Une option a un supplément par unité (0 = gratuite) et peut être épuisée.
 *
 * Les portions (individuelle, moyenne, familiale) restent des variantes :
 * chacune a son propre prix et son propre stock.
 *
 * Le prix payé = prix de la variante ou de l'article (réduction comprise)
 * + suppléments des options choisies. La réduction ne s'applique pas aux
 * suppléments. Le serveur relit toujours les prix : jamais ceux du client.
 *
 * Fichier pur (sans base de données), partagé par l'API et les tests.
 */
import { z } from "zod";

export const OPTION_GROUPS_MAX = 10;
export const OPTIONS_PER_GROUP_MAX = 20;
/** Supplément maximal d'une option (100 000 dans la devise de l'article). */
export const OPTION_PRICE_MAX = 10_000_000;
export const OPTION_NAME_MAX = 60;
export const BUYER_NOTE_MAX = 300;
/** Identifiants envoyés par le client : bornés, comme le reste du corps. */
export const OPTION_IDS_MAX = OPTION_GROUPS_MAX * OPTIONS_PER_GROUP_MAX;

const name = z.string().trim().min(1).max(OPTION_NAME_MAX);
const id = z.string().trim().min(1).max(40);

export const optionInputSchema = z.object({
  /** Option déjà enregistrée : on la garde (les paniers en cours restent valables). */
  id: id.optional(),
  name,
  priceCents: z.number().int().min(0).max(OPTION_PRICE_MAX).default(0),
  isAvailable: z.boolean().default(true),
});

export const optionGroupInputSchema = z.object({
  id: id.optional(),
  name,
  required: z.boolean().default(false),
  minSelect: z.number().int().min(0).max(OPTIONS_PER_GROUP_MAX).optional(),
  maxSelect: z.number().int().min(1).max(OPTIONS_PER_GROUP_MAX).default(1),
  options: z.array(optionInputSchema).min(1).max(OPTIONS_PER_GROUP_MAX),
});

export const optionGroupsInputSchema = z.array(optionGroupInputSchema).max(OPTION_GROUPS_MAX);
export type OptionGroupInput = z.input<typeof optionGroupInputSchema>;

/** Options choisies par le client (identifiants) et ses instructions. */
export const optionIdsSchema = z.array(id).max(OPTION_IDS_MAX);
export const buyerNoteSchema = z.string().max(BUYER_NOTE_MAX * 2).optional().nullable();

export class OptionInputError extends Error {
  constructor(
    message: string,
    readonly code = "OPTIONS_INVALID",
    readonly status = 400,
  ) {
    super(message);
    this.name = "OptionInputError";
  }
}

export type OptionRow = {
  id?: string;
  name: string;
  priceCents: number;
  isAvailable: boolean;
  position: number;
};

export type OptionGroupRow = {
  id?: string;
  name: string;
  required: boolean;
  minSelect: number;
  maxSelect: number;
  position: number;
  options: OptionRow[];
};

const fold = (text: string) =>
  text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLowerCase();

/**
 * Groupes saisis par le vendeur → lignes à enregistrer, ou une erreur claire.
 * Facultatif : `minSelect` vaut 0. Obligatoire : au moins 1, au plus `maxSelect`.
 */
export function checkOptionGroups(input: unknown): OptionGroupRow[] {
  const parsed = optionGroupsInputSchema.safeParse(input);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const where = issue?.path.includes("options") ? "une option" : "un groupe d’options";
    throw new OptionInputError(
      issue?.code === "too_big" && issue.path.length <= 1
        ? `${OPTION_GROUPS_MAX} groupes d’options au plus`
        : `Vérifie ${where} : nom (${OPTION_NAME_MAX} caractères au plus), prix et nombre de choix`,
    );
  }
  const groupNames = new Set<string>();
  const ids = new Set<string>();
  const takeId = (value: string | undefined) => {
    if (!value) return undefined;
    if (ids.has(value)) throw new OptionInputError("Une option apparaît deux fois");
    ids.add(value);
    return value;
  };
  return parsed.data.map((group, position) => {
    const label = group.name.trim();
    if (groupNames.has(fold(label))) {
      throw new OptionInputError(`Deux groupes s’appellent « ${label} »`);
    }
    groupNames.add(fold(label));
    const optionNames = new Set<string>();
    const options = group.options.map((option, index) => {
      const optionLabel = option.name.trim();
      if (optionNames.has(fold(optionLabel))) {
        throw new OptionInputError(`« ${label} » : deux options s’appellent « ${optionLabel} »`);
      }
      optionNames.add(fold(optionLabel));
      return {
        id: takeId(option.id),
        name: optionLabel,
        priceCents: option.priceCents,
        isAvailable: option.isAvailable,
        position: index,
      };
    });
    if (group.maxSelect > options.length) {
      throw new OptionInputError(
        `« ${label} » : pas plus de choix (${group.maxSelect}) que d’options (${options.length})`,
      );
    }
    const minSelect = group.required ? Math.max(1, group.minSelect ?? 1) : 0;
    if (minSelect > group.maxSelect) {
      throw new OptionInputError(`« ${label} » : le minimum de choix dépasse le maximum`);
    }
    return {
      id: takeId(group.id),
      name: label,
      required: group.required,
      minSelect,
      maxSelect: group.maxSelect,
      position,
      options,
    };
  });
}

export type StoredOption = { id: string; name: string; priceCents: number; isAvailable: boolean; position: number };
export type StoredOptionGroup = {
  id: string;
  name: string;
  required: boolean;
  minSelect: number;
  maxSelect: number;
  position: number;
  options: StoredOption[];
};

/** Ce qui est figé sur la commande : le nom et le prix au moment de l'achat. */
export type PickedOption = {
  groupId: string;
  group: string;
  optionId: string;
  name: string;
  priceCents: number;
};

/** Clé d'une ligne de panier : mêmes options = même ligne, dans n'importe quel ordre. */
export function optionsKeyOf(ids: readonly string[] | null | undefined) {
  return [...new Set(ids ?? [])].sort().join(",");
}

/** Instructions du client : espaces resserrés, longueur bornée, vide = rien. */
export function cleanBuyerNote(note: string | null | undefined) {
  const text = (note ?? "").replace(/\s+/g, " ").trim().slice(0, BUYER_NOTE_MAX);
  return text || null;
}

const byPosition = <T extends { position: number }>(a: T, b: T) => a.position - b.position;

/**
 * Vérifie les options choisies et calcule le supplément par unité. Lève une
 * `OptionInputError` si un choix manque, dépasse la limite, n'existe plus ou
 * est épuisé. Sans groupe d'options : rien à choisir, supplément nul.
 */
export function pickOptions(groups: readonly StoredOptionGroup[], ids: readonly string[] | null | undefined) {
  const wanted = new Set(ids ?? []);
  const owner = new Map<string, { group: StoredOptionGroup; option: StoredOption }>();
  for (const group of groups) for (const option of group.options) owner.set(option.id, { group, option });

  const counts = new Map<string, number>();
  for (const optionId of wanted) {
    const found = owner.get(optionId);
    if (!found) {
      throw new OptionInputError("Une option choisie n’existe plus : rouvre l’article", "OPTION_UNKNOWN", 409);
    }
    if (!found.option.isAvailable) {
      throw new OptionInputError(`« ${found.option.name} » n’est plus disponible`, "OPTION_UNAVAILABLE", 409);
    }
    counts.set(found.group.id, (counts.get(found.group.id) ?? 0) + 1);
  }

  const sorted = [...groups].sort(byPosition);
  for (const group of sorted) {
    const count = counts.get(group.id) ?? 0;
    const min = group.required ? Math.max(1, group.minSelect) : 0;
    if (count < min) {
      throw new OptionInputError(
        min > 1 ? `Choisis au moins ${min} options pour « ${group.name} »` : `Choisis une option pour « ${group.name} »`,
        "OPTION_REQUIRED",
      );
    }
    if (count > group.maxSelect) {
      throw new OptionInputError(
        group.maxSelect === 1
          ? `« ${group.name} » : un seul choix`
          : `« ${group.name} » : ${group.maxSelect} choix au plus`,
        "OPTION_TOO_MANY",
      );
    }
  }

  const picked: PickedOption[] = [];
  for (const group of sorted) {
    for (const option of [...group.options].sort(byPosition)) {
      if (wanted.has(option.id)) {
        picked.push({ groupId: group.id, group: group.name, optionId: option.id, name: option.name, priceCents: option.priceCents });
      }
    }
  }
  const optionsCents = picked.reduce((sum, option) => sum + option.priceCents, 0);
  return { picked, optionsCents };
}

/** Comme `pickOptions`, sans lever d'erreur : pour afficher une ligne de panier. */
export function describeOptions(groups: readonly StoredOptionGroup[], ids: readonly string[] | null | undefined) {
  try {
    return { ...pickOptions(groups, ids), problem: null as string | null };
  } catch (error) {
    const known = new Map(groups.flatMap((group) => group.options.map((option) => [option.id, { group, option }] as const)));
    const picked: PickedOption[] = [];
    for (const optionId of new Set(ids ?? [])) {
      const found = known.get(optionId);
      if (found) {
        picked.push({
          groupId: found.group.id,
          group: found.group.name,
          optionId,
          name: found.option.name,
          priceCents: found.option.priceCents,
        });
      }
    }
    return {
      picked,
      optionsCents: picked.reduce((sum, option) => sum + option.priceCents, 0),
      problem: error instanceof Error ? error.message : "Options à revoir",
    };
  }
}

/** Au moins un groupe obligatoire : l'article ne s'achète pas sans choisir. */
export function needsOptions(groups: readonly Pick<StoredOptionGroup, "required">[]) {
  return groups.some((group) => group.required);
}

/** Une option payante : changer la devise de l'article change aussi ces prix. */
export function hasPaidOptions(groups: readonly { options: readonly { priceCents: number }[] }[]) {
  return groups.some((group) => group.options.some((option) => option.priceCents > 0));
}

/** Options figées sur une commande (colonne JSON) : relues sans faire confiance au contenu. */
export function orderOptions(json: unknown): PickedOption[] {
  if (!Array.isArray(json)) return [];
  return json.flatMap((row) => {
    if (!row || typeof row !== "object") return [];
    const item = row as Record<string, unknown>;
    if (typeof item.name !== "string" || !item.name) return [];
    return [
      {
        groupId: typeof item.groupId === "string" ? item.groupId : "",
        group: typeof item.group === "string" ? item.group : "",
        optionId: typeof item.optionId === "string" ? item.optionId : "",
        name: item.name,
        priceCents: Number.isSafeInteger(item.priceCents) ? Math.max(0, item.priceCents as number) : 0,
      },
    ];
  });
}

/** « Frites, Sauce piquante » : les noms des options, dans l'ordre choisi. */
export function orderOptionsLabel(json: unknown) {
  return orderOptions(json)
    .map((option) => option.name)
    .join(", ");
}
