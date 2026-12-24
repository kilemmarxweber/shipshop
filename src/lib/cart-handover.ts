import { createHmac } from "node:crypto";
import { prisma, withDbRetry } from "@/lib/prisma";

/**
 * QR unique du panier (tous les articles d'un même paiement, plusieurs
 * boutiques). Le code est dérivé du paiement avec le secret du serveur : rien
 * à stocker, impossible à deviner. Il ne libère, pour chaque boutique ou
 * livreur qui le scanne, que ses propres articles.
 */
export function cartCode(checkoutId: string) {
  const secret = process.env.BETTER_AUTH_SECRET || process.env.ENCRYPTION_SECRET;
  if (!secret) throw new Error("Secret serveur manquant");
  const digest = createHmac("sha256", secret).update(`cart:${checkoutId}`).digest("hex");
  return `CT-${digest.slice(0, 16).toUpperCase()}`;
}

/*
 * Le lien paiement → commandes est la référence du débit : `PAY:<panier>:<commande>`.
 */
const CART_ID = /^c_[a-f0-9]{24}$/;

export async function cartOrderIds(checkoutId: string) {
  if (!CART_ID.test(checkoutId)) return [];
  const rows = await withDbRetry(() =>
    prisma.walletTransaction.findMany({
      where: { reference: { startsWith: `PAY:${checkoutId}:` } },
      select: { reference: true },
    }),
  );
  return rows.map((row) => row.reference!.slice(`PAY:${checkoutId}:`.length));
}

/** Panier dont vient cette commande, ou null (achat direct). */
export async function cartOfOrder(orderId: string, buyerId: string) {
  const row = await withDbRetry(() =>
    prisma.walletTransaction.findFirst({
      where: { wallet: { userId: buyerId }, reference: { startsWith: "PAY:c_", endsWith: `:${orderId}` } },
      select: { reference: true },
    }),
  );
  const checkoutId = row?.reference?.split(":")[1];
  return checkoutId && CART_ID.test(checkoutId) ? checkoutId : null;
}

export function cartQrPayload(checkoutId: string) {
  return JSON.stringify({ v: 3, k: checkoutId, c: cartCode(checkoutId) });
}
