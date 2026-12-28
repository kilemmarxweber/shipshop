/** Supervision des livraisons : motifs, statuts et calculs (sans base de données). */

export const COMPLAINT_REASONS = {
  LATE_AFTER_PICKUP: "Retard après récupération du colis",
  NO_PROGRESS: "Aucune progression ou livreur injoignable",
  DEADLINE_MISSED: "Délai annoncé non respecté",
  LOST_OR_DAMAGED: "Colis perdu ou endommagé",
  // Signalé au point de retrait d'un colis venu d'une autre ville (lib/shipments/pickup-check).
  NOT_AS_ORDERED: "Article non conforme à la commande",
  COURIER_BEHAVIOUR: "Mauvais comportement du livreur",
  NOT_RECEIVED: "Marqué livré mais non reçu",
  REFUSED_DELIVERY: "Abandon ou refus de livrer",
} as const;
export type ComplaintReason = keyof typeof COMPLAINT_REASONS;

export const COMPLAINT_STATUSES = {
  NEW: "Nouvelle",
  ANALYSIS: "En analyse",
  PARTNER_ASKED: "Partenaire sollicité",
  INTERVENTION: "Intervention en cours",
  RESOLVED: "Résolue",
  REJECTED: "Rejetée",
} as const;
export type ComplaintStatus = keyof typeof COMPLAINT_STATUSES;

export const OPEN_COMPLAINTS: ComplaintStatus[] = ["NEW", "ANALYSIS", "PARTNER_ASKED", "INTERVENTION"];
export const isOpenComplaint = (status: string) => (OPEN_COMPLAINTS as string[]).includes(status);

/** Une plainte close ne se rouvre qu'en analyse ; « Nouvelle » ne revient jamais. */
export function canMoveComplaint(from: string, to: string) {
  if (from === to || to === "NEW" || !(to in COMPLAINT_STATUSES)) return false;
  return isOpenComplaint(from) || to === "ANALYSIS";
}

export const ACTION_KINDS = {
  NOTE: "Note",
  EXPLANATION_REQUEST: "Demande d'explication",
  PLAN_REQUEST: "Plan de résolution exigé",
  WARNING: "Avertissement",
  SUSPENSION: "Suspension",
  REACTIVATION: "Réactivation",
  PARTNERSHIP_END: "Fin de partenariat",
  REASSIGNMENT: "Réaffectation",
  COMPLAINT_STATUS: "Suivi de plainte",
  INCIDENT_CLOSED: "Incident clos",
  TRANSFER: "Remise entre livreurs",
  SETTINGS: "Réglages",
} as const;
export type ActionKind = keyof typeof ACTION_KINDS;

/** Sanctions : visibles et contestables par la société. */
export const CONTESTABLE: ActionKind[] = ["WARNING", "SUSPENSION", "PARTNERSHIP_END"];
/** Demandes qui attendent une réponse de la société. */
export const ANSWERABLE: ActionKind[] = ["EXPLANATION_REQUEST", "PLAN_REQUEST"];

export type AssignmentRow = {
  orderId: string;
  courierId: string;
  companyId: string | null;
  acceptedAt: Date | null;
  pickedUpAt: Date | null;
  deliveredAt: Date | null;
  failedAt: Date | null;
  endReason: string | null;
  dueAt: Date | null;
};

export type Indicators = {
  assigned: number;
  accepted: number;
  pickedUp: number;
  delivered: number;
  /** Livrées avec une échéance : dénominateur de la ponctualité. */
  timed: number;
  onTime: number;
  onTimeRate: number | null;
  avgLateMinutes: number | null;
  majorLate: number;
  /** Retirées avant la récupération (réaffectée ou retirée). */
  withdrawn: number;
  transferred: number;
  failed: number;
  returned: number;
  cancelled: number;
  /** Récupérées, ni livrées ni closes. */
  pickedNotDelivered: number;
  /** Échéance dépassée, course toujours en cours. */
  lateOpen: number;
};

export function indicators(rows: AssignmentRow[], majorLateMinutes: number, now: Date): Indicators {
  let accepted = 0, pickedUp = 0, delivered = 0, timed = 0, onTime = 0, lateSum = 0, late = 0, majorLate = 0;
  let withdrawn = 0, transferred = 0, failed = 0, returned = 0, cancelled = 0, pickedNotDelivered = 0, lateOpen = 0;
  for (const row of rows) {
    if (row.acceptedAt || row.pickedUpAt) accepted += 1;
    if (row.pickedUpAt) pickedUp += 1;
    if (row.failedAt) failed += 1;
    if (row.endReason === "REASSIGNED" || row.endReason === "REMOVED") withdrawn += 1;
    if (row.endReason === "TRANSFERRED") transferred += 1;
    if (row.endReason === "RETURNED") returned += 1;
    if (row.endReason === "CANCELLED") cancelled += 1;
    if (row.endReason === "DELIVERED") {
      delivered += 1;
      if (row.dueAt && row.deliveredAt) {
        timed += 1;
        const minutes = (row.deliveredAt.getTime() - row.dueAt.getTime()) / 60_000;
        if (minutes <= 0) onTime += 1;
        else {
          late += 1;
          lateSum += minutes;
          if (minutes >= majorLateMinutes) majorLate += 1;
        }
      }
    }
    if (!row.endReason) {
      if (row.pickedUpAt) pickedNotDelivered += 1;
      if (row.dueAt && row.dueAt < now) lateOpen += 1;
    }
  }
  return {
    assigned: rows.length, accepted, pickedUp, delivered, timed, onTime,
    onTimeRate: timed ? Math.round((onTime / timed) * 100) : null,
    avgLateMinutes: late ? Math.round(lateSum / late) : null,
    majorLate, withdrawn, transferred, failed, returned, cancelled, pickedNotDelivered, lateOpen,
  };
}

/** Palier d'alerte : 0 à l'heure, 1 en retard, 2 retard important. */
export function delayLevel(dueAt: Date, now: Date, lateMinutes: number, majorMinutes: number) {
  const late = (now.getTime() - dueAt.getTime()) / 60_000;
  return late >= majorMinutes ? 2 : late >= lateMinutes ? 1 : 0;
}
