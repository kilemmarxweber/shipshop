/**
 * Choix des notifications remises en une fois à un téléphone « pull »
 * (fonction pure, testée sans base).
 *
 * Un téléphone resté hors ligne ne doit pas sonner trente fois : on garde la
 * plus récente de chaque groupe (conversation, commande), l'important d'abord,
 * et on plafonne le lot. Le reste important attend le passage suivant ; le
 * reste secondaire est abandonné (il reste visible dans l'app).
 */
export type PullCandidate = {
  deliveryId: string;
  groupKey: string | null;
  priority: string;
  createdAt: number;
};

export const PULL_BATCH = 12;

const important = (priority: string) => priority === "critical" || priority === "high";

export function selectPullBatch<T extends PullCandidate>(rows: T[], max = PULL_BATCH) {
  const drop: string[] = [];
  const latest = new Map<string, { row: T; count: number }>();
  for (const row of [...rows].sort((a, b) => b.createdAt - a.createdAt)) {
    const key = row.groupKey ?? row.deliveryId;
    const kept = latest.get(key);
    if (!kept) latest.set(key, { row, count: 1 });
    else {
      kept.count += 1;
      drop.push(row.deliveryId);
    }
  }
  const ranked = [...latest.values()].sort(
    (a, b) =>
      Number(important(b.row.priority)) - Number(important(a.row.priority)) ||
      b.row.createdAt - a.row.createdAt,
  );
  const show = ranked.slice(0, max);
  const rest = ranked.slice(max);
  for (const { row } of rest) if (!important(row.priority)) drop.push(row.deliveryId);
  return {
    /** De la plus ancienne à la plus récente : la dernière affichée est en haut. */
    show: show.sort((a, b) => a.row.createdAt - b.row.createdAt),
    drop,
    hasMore: rest.some(({ row }) => important(row.priority)),
  };
}
