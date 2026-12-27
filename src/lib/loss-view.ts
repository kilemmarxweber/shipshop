/**
 * Colis déclaré perdu ou abîmé par la société de livraison : ce qu'en lisent le
 * client et la boutique. Même fichier sur le site et dans l'application.
 */
export type LossView = {
  /** LOST ou DAMAGED. */
  type: string;
  /** OPEN : dossier en cours ; REPLACED : nouvel article en route ; REFUNDED : client remboursé. */
  state: "OPEN" | "REPLACED" | "REFUNDED";
  /** Nouvelle commande, sans rien à payer. */
  replacementOrderId: string | null;
  /** Boutique : la vente du colis perdu lui a été payée. */
  paid?: boolean;
};

export type LossSide = "BUYER" | "SHOP";

export const lossTitle = (loss: Pick<LossView, "type">) =>
  loss.type === "DAMAGED" ? "Colis abîmé pendant la livraison" : "Colis perdu pendant la livraison";

export function lossText(loss: LossView, side: LossSide) {
  if (side === "SHOP") {
    if (!loss.paid) return "La vente vous sera payée dès que la société de livraison aura réglé la perte.";
    return loss.replacementOrderId
      ? "La vente vous est payée. Un nouvel article est à préparer : c’est une autre commande."
      : "La vente vous est payée.";
  }
  switch (loss.state) {
    case "REPLACED":
      return "Un nouvel article est envoyé : suivez-le dans la nouvelle commande. Vous n’avez rien à payer.";
    case "REFUNDED":
      return "L’article n’est plus disponible : vous êtes remboursé en entier sur votre portefeuille, livraison comprise.";
    default:
      return "La société de livraison le remplace à ses frais. Vous recevrez un nouvel article ou, s’il est introuvable, un remboursement complet. Vous n’avez rien à payer ni à faire.";
  }
}
