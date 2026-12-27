/** Refus lisible d'une action de livraison, avec son statut HTTP. */
export class DeliveryError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    /** Code stable pour l'app (ex. PARCEL_SCAN_REQUIRED). */
    public readonly code?: string,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message);
  }
}
