/** On n'achète pas dans sa propre boutique : même message au panier, au paiement et en précommande. */
export const OWN_PRODUCT_MESSAGE = "C'est ton article : tu ne peux pas l'acheter avec ce compte";

/** Équipier de la boutique : même refus (ventes fictives, récompenses). */
export const TEAM_PRODUCT_MESSAGE = "Tu fais partie de l’équipe de cette boutique : tu ne peux pas y acheter";

export const isOwnProduct = (ownerUserId: string | null | undefined, userId: string | null | undefined) =>
  Boolean(ownerUserId && ownerUserId === userId);
