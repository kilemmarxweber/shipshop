/**
 * Activation progressive de la précommande ShipDeal 2.0 :
 *   SHIPDEAL_PREORDER_ENABLED=1 côté serveur
 *   ET boutique vérifiée (KYC vendeur du propriétaire approuvé)
 *   ET shop.shipDealPreorderEnabled (boutique pilote).
 *
 * Le client paie avant que le produit soit en stock : seule une boutique
 * dont l'identité du vendeur a été contrôlée peut encaisser à l'avance.
 *
 * Désactiver bloque les NOUVELLES précommandes (création et paiement) ;
 * les précommandes déjà payées continuent leur cycle jusqu'à la remise.
 * Les achats classiques ne dépendent jamais de ce réglage.
 */
import type { Prisma, PrismaClient } from "@/generated/prisma/client";

export function preorderFeatureEnabled() {
  const raw = process.env.SHIPDEAL_PREORDER_ENABLED?.trim().toLowerCase();
  return raw === "1" || raw === "true" || raw === "yes";
}

/** Pourquoi une boutique ne peut pas (encore) vendre en précommande. */
export type PreorderBlock = "FEATURE_OFF" | "SHOP_NOT_VERIFIED" | "PILOT_OFF";

export function preorderBlock(
  shop: { shipDealPreorderEnabled: boolean },
  ownerVerified: boolean,
): PreorderBlock | null {
  if (!preorderFeatureEnabled()) return "FEATURE_OFF";
  if (!ownerVerified) return "SHOP_NOT_VERIFIED";
  if (!shop.shipDealPreorderEnabled) return "PILOT_OFF";
  return null;
}

export function shopCanPreorder(
  shop: { shipDealPreorderEnabled: boolean },
  ownerVerified: boolean,
) {
  return preorderBlock(shop, ownerVerified) === null;
}

export const PREORDER_BLOCK_MESSAGE: Record<PreorderBlock, string> = {
  FEATURE_OFF: "La précommande n'est pas encore ouverte",
  SHOP_NOT_VERIFIED:
    "La précommande est réservée aux boutiques vérifiées : faites d'abord valider votre identité vendeur (KYC)",
  PILOT_OFF: "La précommande n'est pas encore activée pour cette boutique",
};

type Db = PrismaClient | Prisma.TransactionClient;

/** Boutique vérifiée = KYC vendeur du propriétaire approuvé. */
export async function shopOwnerVerified(
  db: Db,
  ownerUserId: string | null | undefined,
) {
  if (!ownerUserId) return false;
  const kyc = await db.sellerKyc.findUnique({
    where: { userId: ownerUserId },
    select: { status: true },
  });
  return kyc?.status === "APPROVED";
}

/** Accès précommande d'une boutique, avec la raison d'un refus. */
export async function loadPreorderAccess(
  db: Db,
  shop: { ownerUserId: string | null; shipDealPreorderEnabled: boolean },
) {
  const verified = await shopOwnerVerified(db, shop.ownerUserId);
  const block = preorderBlock(shop, verified);
  return { verified, block, canPreorder: block === null };
}
