import type { Prisma } from "@/generated/prisma/client";
import { fingerprintPayload } from "@/lib/payments/idempotent-op";
import { lockWalletByUser } from "@/lib/payments/ledger";

type Tx = Prisma.TransactionClient;

export function cartCheckoutFingerprint(
  userId: string,
  items: { productId: string; quantity: number; variantKey?: string }[],
) {
  const cart = [...items]
    .map((item) => ({
      productId: item.productId,
      quantity: Math.max(1, item.quantity),
      // Sans variante, l'empreinte reste celle d'avant.
      ...(item.variantKey ? { variantKey: item.variantKey } : {}),
    }))
    .sort((a, b) =>
      `${a.productId}${a.variantKey ?? ""}`.localeCompare(`${b.productId}${b.variantKey ?? ""}`),
    );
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
