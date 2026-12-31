/**
 * Notes de l'historique d'une commande (`DeliveryEvent.note`) : le client, la
 * boutique et le livreur les lisent. Ni adresse de livreur, ni code interne.
 */

/** Étape enregistrée sans autre texte. */
export const STATUS_NOTE_FR: Record<string, string> = {
  PAID: "Commande payée",
  ASSIGNED: "Livreur assigné",
  FULFILLING: "Commande en préparation",
  OUT_FOR_DELIVERY: "Colis en route",
  READY_FOR_PICKUP: "Commande prête au retrait",
  AWAITING_CONFIRM: "Colis remis, réception à confirmer",
  DELIVERED: "Commande livrée",
  PICKED_UP: "Commande retirée",
  FAILED: "Livraison échouée",
  REFUNDED: "Commande remboursée",
  CANCELLED: "Commande annulée",
};

/** Étapes d'un signalement après remise (`OrderIssue.status`). */
export const ISSUE_STATUS_LABELS: Record<string, string> = {
  OPEN: "En attente du Business",
  SELLER_REPLIED: "Le Business a répondu",
  CHANGE_CONFIRMED: "Changement accepté",
  RESOLVED: "Clôturé",
  REJECTED: "Refusé",
};

/** Attribution d'un livreur. La durée est sur la carte de suivi, qui la recalcule. */
export function courierNote(name: string) {
  return `Livreur assigné : ${name}`;
}

/** Pour le client : sans le motif interne d'un changement de livreur. */
export const buyerNote = (note: string) => cleanEventNote(note).replace(/ · motif : [\s\S]*$/, "");

/**
 * Notes déjà en base, écrites avant le 26/12/2026 :
 * « Livreur auto: Jo · base 12 av. X · 3.2 km de la boutique · ETA 35 min · (FREE) »,
 * « Statut → FULFILLING », « Signalement → SELLER_REPLIED ».
 */
export function cleanEventNote(note: string) {
  const plain = note
    .replace(/^Statut → ([A-Z_]+)/, (_, status: string) => STATUS_NOTE_FR[status] ?? "Commande mise à jour")
    .replace(
      /^Signalement → ([A-Z_]+)/,
      (_, status: string) => // Première lettre seule : « Business » garde sa majuscule.
      `Signalement : ${(ISSUE_STATUS_LABELS[status] ?? "mis à jour").replace(/^./, (c) => c.toLowerCase())}`,
    );
  if (!plain.includes("Livreur auto: ")) return plain;
  return plain
    .replace("Livreur auto: ", "Livreur assigné : ")
    .replace(/ · base .*?(?= · [\d.,]+ km\b)/, "")
    .replace(/ · [\d.,]+ km(?: de la boutique| du Business)?(?= · |$)/, "")
    .replace(/ · ETA ~?(?:\d+ h )?\d+ min/, "")
    .replace(/ · \((?:FREE|SAME_AREA|NEAREST_BUSY)\)/, "");
}
