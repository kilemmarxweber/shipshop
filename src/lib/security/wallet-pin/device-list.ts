/**
 * Liste des appareils sans doublon. Un même nom peut revenir sous plusieurs
 * identifiants (application réinstallée, cookies effacés) : une seule ligne.
 * L'appareil en cours reste toujours à part, pour qu'un autre téléphone du même
 * modèle ne se cache jamais derrière lui.
 */
export type DeviceRow = {
  id: string;
  deviceHash: string;
  label: string | null;
  createdAt: Date;
  lastSeenAt: Date;
  lastAction: string | null;
  lastActionAt: Date | null;
  revokedAt: Date | null;
};

export type ListedDevice = Omit<DeviceRow, "deviceHash"> & { current: boolean };

/** `rows` : le plus récemment utilisé d'abord. */
export function groupDevices(rows: DeviceRow[], currentHash: string | null): ListedDevice[] {
  const groups = new Map<string, ListedDevice>();
  for (const { deviceHash, ...row } of rows) {
    const current = deviceHash === currentHash;
    const key = current ? "current" : `${row.revokedAt ? "off" : "on"}:${row.label ?? ""}`;
    const group = groups.get(key);
    if (!group) {
      groups.set(key, { ...row, current });
      continue;
    }
    if (row.createdAt < group.createdAt) group.createdAt = row.createdAt;
    if (row.lastActionAt && (!group.lastActionAt || row.lastActionAt > group.lastActionAt)) {
      group.lastAction = row.lastAction;
      group.lastActionAt = row.lastActionAt;
    }
  }
  return [...groups.values()].sort(
    (a, b) => Number(b.current) - Number(a.current) || b.lastSeenAt.getTime() - a.lastSeenAt.getTime(),
  );
}
