/**
 * Règlement vendeur d'une commande, tel que la boutique le voit. L'acheteur ne
 * le reçoit jamais (voir order-privacy.ts).
 */
export type SettlementStatus = "pending" | "available" | "adjusting" | "refunded";

export type Settlement = {
  currency: string;
  grossCents: number;
  feeBps: number;
  commissionCents: number;
  creatorCents: number;
  netCents: number;
  status: SettlementStatus;
  /** Avant la remise : le taux définitif est fixé à la confirmation. */
  estimated: boolean;
  /** Remboursement après remise : ce que la boutique rend. */
  returnCents: number;
};

export const SETTLEMENT_LABEL: Record<SettlementStatus, string> = {
  pending: "En attente",
  available: "Disponible",
  adjusting: "Ajusté, à rendre",
  refunded: "Remboursé",
};

export function settlementStatus(input: {
  orderStatus: string;
  released: boolean;
  /** Remboursement décidé après la remise (OrderRefund.status). */
  refundStatus?: string | null;
}): SettlementStatus {
  if (input.refundStatus === "REFUNDED") return "refunded";
  if (input.refundStatus) return "adjusting";
  if (input.orderStatus === "CANCELLED" || input.orderStatus === "REFUNDED") return "refunded";
  return input.released ? "available" : "pending";
}

/** 450 → « 4,5 % ». */
export function ratePct(bps: number) {
  return `${(bps / 100).toLocaleString("fr-FR", { maximumFractionDigits: 2 })} %`;
}
