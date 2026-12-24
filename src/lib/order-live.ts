/**
 * Remise d'une commande : faut-il encore montrer le QR, et à quel rythme
 * relire. Copie à l'identique dans l'app : ShipShop/src/order-live.ts.
 */
export type LiveOrder = {
  status: string;
  pickupReceipt?: { scannedAt?: unknown; redeemedAt?: unknown } | null;
};

const CLOSED = new Set(["PICKED_UP", "DELIVERED", "CANCELLED", "REFUNDED", "FAILED"]);

/** `waiting` : à remettre ; `scanned` : à confirmer par l'acheteur ; `done` : terminé. */
export function handoverState(order: LiveOrder): "waiting" | "scanned" | "done" {
  if (order.pickupReceipt?.redeemedAt || CLOSED.has(order.status)) return "done";
  if (order.status === "AWAITING_CONFIRM" || order.pickupReceipt?.scannedAt) return "scanned";
  return "waiting";
}

/** Un QR couvre tout le colis : il reste tant qu'un article n'est pas scanné. */
export function qrStillNeeded(items: LiveOrder[]) {
  return items.some((item) => handoverState(item) === "waiting");
}

/** Millisecondes avant de relire, ou `false` quand plus rien ne peut changer. */
export function orderRefreshMs(items: LiveOrder[]): number | false {
  const open = items.filter((item) => handoverState(item) !== "done");
  if (!open.length) return false;
  if (open.some((item) => handoverState(item) === "scanned")) return 4_000;
  // Au comptoir, le scan peut arriver d'une seconde à l'autre.
  return open.some((item) => item.status === "READY_FOR_PICKUP") ? 5_000 : 15_000;
}
