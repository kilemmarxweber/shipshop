import { walletEntryWord } from "@/lib/status-words";

/**
 * « Paiements » côté plateforme : toutes les écritures de portefeuille (achats,
 * ventes, remboursements, recharges, retraits…), en lecture seule. Les
 * mouvements Mobile Money (money_movement) n'en sont qu'une petite partie.
 */
export const OPERATION_GROUPS = {
  purchases: ["PURCHASE"],
  sales: ["ESCROW_RELEASE", "COURIER_PAYOUT"],
  refunds: ["REFUND"],
  deposits: ["DEPOSIT"],
  withdrawals: ["WITHDRAWAL"],
  transfers: ["TRANSFER_IN", "TRANSFER_OUT"],
  fees: ["PLATFORM_FEE"],
} as const;

export type OperationGroup = keyof typeof OPERATION_GROUPS;

export function isOperationGroup(value: string): value is OperationGroup {
  return Object.prototype.hasOwnProperty.call(OPERATION_GROUPS, value);
}

type Row = {
  type: string;
  amountCents: number;
  reference?: string | null;
  metadata?: unknown;
};

/** Le nom de l'écriture. Les métadonnées restent sur le serveur. */
export function operationLabel(row: Row): string {
  const detail = (row.metadata ?? {}) as {
    transport?: string;
    preorderAdvanceReclaim?: unknown;
  };
  if (detail.transport === "PAID") {
    return row.type === "PURCHASE" ? "Transport payé" : "Transport reçu, à payer au transporteur";
  }
  if (detail.transport === "REFUNDED") {
    return row.type === "REFUND" ? "Transport remboursé" : "Transport rendu au client";
  }
  if (detail.transport === "DELIVERY_PAID") return "Livraison à domicile payée";
  if (detail.transport === "DELIVERY_REFUNDED") return "Livraison à domicile remboursée";
  if (detail.transport === "RUN_PAID") return "Course de l’article signalé";
  if (detail.transport === "RUN_REFUNDED") return "Course remboursée";
  if (row.type === "PURCHASE") return "Achat";
  if (row.type === "REFUND") return "Remboursement";
  if (row.type === "DEPOSIT") return "Recharge";
  if (row.type === "WITHDRAWAL") return "Retrait";
  if (row.type === "TRANSFER_IN") return "Argent reçu";
  if (row.type === "TRANSFER_OUT") return "Argent envoyé";
  if (row.type === "ADJUSTMENT") {
    return detail.preorderAdvanceReclaim ? "Précommande annulée, avance rendue" : "Ajustement";
  }
  return walletEntryWord(row);
}

/** Vrai quand l'argent sort du portefeuille de la personne. */
export function operationOutgoing(row: Row): boolean {
  if (row.amountCents < 0) return true;
  return (
    row.type === "PURCHASE" ||
    row.type === "TRANSFER_OUT" ||
    row.type === "WITHDRAWAL" ||
    row.type === "PLATFORM_FEE" ||
    row.type === "SHIPCASH_CLAWBACK"
  );
}
