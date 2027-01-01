/** Les codes du suivi, en mots. */
export const ORDER_STATUS_WORD: Record<string, string> = {
  PAID: "Payée",
  ASSIGNED: "Livreur assigné",
  FULFILLING: "En préparation",
  OUT_FOR_DELIVERY: "En livraison",
  READY_FOR_PICKUP: "Prête au retrait",
  AWAITING_CONFIRM: "Réception à confirmer",
  DELIVERED: "Livrée",
  PICKED_UP: "Retirée",
  FAILED: "Échec de livraison",
  REFUNDED: "Remboursée",
  CANCELLED: "Annulée",
};

export function orderStatusWord(order: {
  status: string;
  deliveryStage?: string | null;
  courierPickedUpAt?: Date | null;
  returnedAt?: Date | null;
}) {
  const closed = ["CANCELLED", "REFUNDED", "DELIVERED", "PICKED_UP"].includes(order.status);
  if (!closed && order.deliveryStage === "DELIVERY_FAILED" && order.courierPickedUpAt && !order.returnedAt) {
    return "Colis à rapporter";
  }
  return ORDER_STATUS_WORD[order.status] ?? "En cours";
}

export const MOVEMENT_STATUS_LABEL: Record<string, string> = {
  CREATED: "Créé",
  AWAITING_FUNDS: "Fonds attendus",
  POSTED: "Confirmé",
  EXPIRED: "Expiré",
  FAILED: "Échoué",
  REJECTED: "Refusé",
};

export const WITHDRAWAL_STATUS_LABEL: Record<string, string> = {
  PENDING: "En attente",
  PAID: "Payé",
  FAILED: "Échoué",
};

export const CANCEL_REQUEST_LABEL: Record<string, string> = {
  PENDING: "À décider",
  APPROVED: "Retour du colis attendu",
  DONE: "Acceptée",
  REJECTED: "Refusée",
  WITHDRAWN: "Retirée",
};

export const ISSUE_STATUS_LABEL: Record<string, string> = {
  OPEN: "Ouvert",
  SELLER_REPLIED: "Business a répondu",
  CHANGE_CONFIRMED: "Échange convenu",
  RESOLVED: "Réglé",
  REJECTED: "Refusé",
};

export const SERVICE_LABEL: Record<string, string> = {
  BOOST: "ShopBoost",
  PRO: "Abonnement ShopPro",
  GIFT: "Part Kuetu Shop sur un cadeau",
  ADS: "Publicité",
  LIVE_PASS: "Forfait direct",
  LIVE_PASS_HELD: "Forfait à reverser à un artiste",
};
