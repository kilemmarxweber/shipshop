/**
 * Choix du découpage d'un panier en missions, sans base de données : le moins
 * cher gagne, sauf retard excessif pour le client, et un livreur ne porte
 * qu'une mission à la fois.
 */

/** Toutes les façons de répartir les éléments en groupes. */
export function partitions<T>(items: T[]): T[][][] {
  if (items.length === 0) return [[]];
  const [head, ...tail] = items as [T, ...T[]];
  return partitions(tail).flatMap((groups) => [
    [[head], ...groups],
    ...groups.map((group, i) => groups.map((other, j) => (i === j ? [head, ...group] : other))),
  ]);
}

export type GroupChoice = {
  feeUsdCents: number;
  durationMin: number;
  /** Retard sur la plus longue des courses directes. */
  delayMin: number;
  /** Livreurs possibles, le meilleur d'abord. */
  couriers: string[];
  /** Autres sociétés, à leur tarif, si les livreurs ci-dessus sont tous pris ; la moins chère d'abord. */
  others?: { feeUsdCents: number; couriers: string[] }[];
};

/**
 * Meilleur découpage. `groups` contient, pour chaque regroupement, ses indices
 * de boutiques et son évaluation (null : impossible). Renvoie les groupes
 * retenus avec leur livreur.
 */
export function bestPartition(
  count: number,
  evaluate: (group: number[]) => GroupChoice | null,
  maxDelay: number,
) {
  const all = [...Array(count).keys()];
  type Picked = {
    group: number[];
    choice: GroupChoice;
    courier: string | null;
    feeUsdCents: number;
    /** Rang dans `choice.others` si une autre société prend la course. */
    other: number | null;
  };
  const assign = (groups: number[][]) => {
    const used = new Set<string>();
    const picked: Picked[] = [];
    // Les groupes les plus gros choisissent d'abord.
    for (const group of [...groups].sort((a, b) => b.length - a.length)) {
      const choice = evaluate(group);
      if (!choice) return null;
      const free = (ids: string[]) => ids.find((id) => !used.has(id)) ?? null;
      let courier = free(choice.couriers);
      let other: number | null = null;
      if (!courier) {
        const at = (choice.others ?? []).findIndex((row) => free(row.couriers));
        if (at >= 0) {
          other = at;
          courier = free(choice.others![at]!.couriers);
        }
      }
      if (!courier && groups.length > 1) return null;
      if (courier) used.add(courier);
      picked.push({
        group,
        choice,
        courier: courier ?? choice.couriers[0] ?? null,
        feeUsdCents: other === null ? choice.feeUsdCents : choice.others![other]!.feeUsdCents,
        other,
      });
    }
    return picked;
  };
  let best: { picked: Picked[]; fee: number; duration: number } | null = null;
  for (const groups of candidatePartitions(all, evaluate, maxDelay)) {
    if (groups.some((group) => group.length > 1 && (evaluate(group)?.delayMin ?? Infinity) > maxDelay)) continue;
    const picked = assign(groups);
    if (!picked) continue;
    const fee = picked.reduce((sum, row) => sum + row.feeUsdCents, 0);
    const duration = Math.max(...picked.map((row) => row.choice.durationMin));
    if (
      !best ||
      fee < best.fee ||
      (fee === best.fee && picked.length < best.picked.length) ||
      (fee === best.fee && picked.length === best.picked.length && duration < best.duration)
    ) {
      best = { picked, fee, duration };
    }
  }
  if (best) return best.picked;
  // Pas assez de livreurs pour séparer : une seule tournée, sinon chacun à part.
  const alone = (group: number[], choice: GroupChoice): Picked => ({
    group,
    choice,
    courier: choice.couriers[0] ?? null,
    feeUsdCents: choice.feeUsdCents,
    other: null,
  });
  const tour = evaluate(all);
  if (tour?.couriers.length) return [alone(all, tour)];
  return all.map((i) => alone([i], evaluate([i])!));
}

/** Jusqu'à 6 boutiques : tous les découpages. Au-delà : fusions deux à deux. */
function candidatePartitions(
  all: number[],
  evaluate: (group: number[]) => GroupChoice | null,
  maxDelay: number,
) {
  if (all.length <= 6) return partitions(all);
  let groups = all.map((i) => [i]);
  const out = [groups, [all]];
  for (;;) {
    let pick: { next: number[][]; gain: number } | null = null;
    for (let i = 0; i < groups.length; i += 1) {
      for (let j = i + 1; j < groups.length; j += 1) {
        const merged = [...groups[i]!, ...groups[j]!];
        if (merged.length > 6) continue;
        const choice = evaluate(merged);
        if (!choice || choice.delayMin > maxDelay) continue;
        const gain = evaluate(groups[i]!)!.feeUsdCents + evaluate(groups[j]!)!.feeUsdCents - choice.feeUsdCents;
        if (!pick || gain > pick.gain) {
          pick = { next: [...groups.filter((_, k) => k !== i && k !== j), merged], gain };
        }
      }
    }
    if (!pick) return out;
    groups = pick.next;
    out.push(groups);
  }
}
