/**
 * Tour de rôle entre livreurs, toutes sociétés confondues. La zone et la
 * disponibilité disent qui peut prendre la course ; parmi ceux qui sont à peu
 * près aussi proches, c'est à celui qui en a reçu le moins. Chaque société
 * reçoit donc des courses à la hauteur de ses livreurs présents dans la zone.
 */
export type Turn = {
  /** Livreur de la boutique qui livre. */
  ownShop: boolean;
  /** Sa zone couvre l'adresse du client. */
  covers: boolean;
  reason: "FREE" | "SAME_AREA" | "NEAREST_BUSY";
  activeOrders: number;
  /** Distance jusqu'au colis. */
  pickupKm: number;
  /** Courses reçues sur les dernières 24 h, refus compris. */
  recentJobs: number;
  /** Date de sa dernière course ; 0 : jamais. */
  lastJobAt: number;
};

/** Écart de distance admis pour faire passer un livreur avant un plus proche. */
export const fairRadiusKm = () => {
  const raw = process.env.DELIVERY_FAIR_RADIUS_KM;
  const value = Number(raw);
  return raw && Number.isFinite(value) && value >= 0 ? value : 3;
};

/**
 * Disponible (libre, ou déjà en route vers la même commune) avant occupé ;
 * ensuite la zone. La distance se compare à l'intérieur de chaque groupe.
 */
const tier = (row: Turn) =>
  (row.ownShop ? 0 : 4) + (row.reason === "NEAREST_BUSY" ? 2 : 0) + (row.covers ? 0 : 1);

/** Du prochain à servir au dernier. `sameTurn` : ex aequo avec le premier. */
export function rankByTurn<T extends Turn>(rows: T[], radiusKm = fairRadiusKm()) {
  const closest = new Map<number, number>();
  for (const row of rows) closest.set(tier(row), Math.min(closest.get(tier(row)) ?? Infinity, row.pickupKm));
  const far = (row: T) => (row.pickupKm > closest.get(tier(row))! + radiusKm ? 1 : 0);
  const turn = (a: T, b: T) =>
    tier(a) - tier(b) ||
    far(a) - far(b) ||
    (far(a) ? a.pickupKm - b.pickupKm : 0) ||
    a.activeOrders - b.activeOrders ||
    a.recentJobs - b.recentJobs ||
    a.lastJobAt - b.lastJobAt;
  const sorted = [...rows].sort((a, b) => turn(a, b) || a.pickupKm - b.pickupKm);
  return sorted.map((row) => ({ row, sameTurn: turn(sorted[0]!, row) === 0 }));
}
