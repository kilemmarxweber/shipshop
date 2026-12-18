/**
 * Statut d'un partenariat de livraison, dérivé des colonnes existantes :
 * terminé (`endedAt`) > suspendu (`isActive = false`) > actif.
 */
export type PartnerStatus = "active" | "suspended" | "ended";

export function partnerStatus(company: { isActive: boolean; endedAt: Date | null }): PartnerStatus {
  if (company.endedAt) return "ended";
  return company.isActive ? "active" : "suspended";
}

export type PartnerAction = "suspend" | "reactivate" | "end";

/** Transitions permises (réactiver vaut aussi pour un partenariat terminé). */
export function canTransition(from: PartnerStatus, action: PartnerAction) {
  if (action === "suspend") return from === "active";
  if (action === "reactivate") return from !== "active";
  return from !== "ended";
}
