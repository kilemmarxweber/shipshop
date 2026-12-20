import type { Prisma } from "@/generated/prisma/client";
import { fingerprintPayload } from "@/lib/payments/idempotent-op";
import { lockWalletByUser } from "@/lib/payments/ledger";

type Tx = Prisma.TransactionClient;

export function cartCheckoutFingerprint(
  userId: string,
  items: { productId: string; quantity: number }[],
) {
  const cart = [...items]
    .map((item) => ({
      productId: item.productId,
      quantity: Math.max(1, item.quantity),
    }))
    .sort((a, b) => a.productId.localeCompare(b.productId));
  return fingerprintPayload({ userId, cart });
}

/** Référence du paiement : une par clé, pour que racheter le même panier soit un nouvel achat. */
export function checkoutPaymentId(userId: string, key: string) {
  return `c_${fingerprintPayload({ userId, key }).slice(0, 24)}`;
}

export async function lockBuyerCheckout(tx: Tx, userId: string) {
  try {
    await lockWalletByUser(tx, userId);
  } catch {
    throw new Error("Portefeuille introuvable");
  }
}
