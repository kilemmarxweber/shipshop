/** On n'achète pas dans sa propre boutique : même message au panier, au paiement et en précommande. */
export const OWN_PRODUCT_MESSAGE = "C'est ton article : tu ne peux pas l'acheter avec ce compte";

export const isOwnProduct = (ownerUserId: string | null | undefined, userId: string | null | undefined) =>
  Boolean(ownerUserId && ownerUserId === userId);
