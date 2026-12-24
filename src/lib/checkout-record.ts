/**
 * Commande principale : un paiement = une référence, avec une sous-commande
 * (ShopHandover) par boutique. Son identifiant est le numéro de paiement déjà
 * écrit dans le portefeuille.
 */
import { createHash } from "node:crypto";
import type { FulfillmentType, Prisma } from "@/generated/prisma/client";

const ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";

/** `CMD-XXXX-XXXX`, toujours la même pour un paiement (achat et reprise). */
export function checkoutReference(checkoutId: string) {
  const hash = createHash("sha256").update(checkoutId).digest();
  let body = "";
  for (let i = 0; i < 8; i += 1) body += ALPHABET[hash[i]! % ALPHABET.length];
  return `CMD-${body.slice(0, 4)}-${body.slice(4)}`;
}

export async function recordCheckout(
  tx: Prisma.TransactionClient,
  input: {
    checkoutId: string;
    buyerId: string;
    orderIds: string[];
    fulfillmentType: FulfillmentType;
    deliveryCityId?: string | null;
    deliveryCity?: string | null;
    deliveryAddress?: string | null;
    contactPhone?: string | null;
    createdAt?: Date;
  },
) {
  const { checkoutId: id, orderIds, ...data } = input;
  await tx.checkout.upsert({
    where: { id },
    create: { ...data, id, reference: checkoutReference(id) },
    update: {},
  });
  const where = { id: { in: orderIds }, buyerId: input.buyerId };
  await tx.order.updateMany({ where, data: { checkoutId: id } });
  // Les missions de livraison et de collecte de ce paiement.
  await tx.deliveryMission.updateMany({
    where: { buyerId: input.buyerId, OR: [{ orders: { some: where } }, { collectOrders: { some: where } }] },
    data: { checkoutId: id },
  });
  await tx.shopHandover.updateMany({
    where: { buyerId: input.buyerId, orders: { some: where } },
    data: { checkoutId: id },
  });
}

const DONE = new Set(["PICKED_UP", "DELIVERED"]);
// Un article en échec (FAILED) n'est ni reçu ni remboursé : il reste attendu.
const DROPPED = new Set(["CANCELLED", "REFUNDED"]);

/** Avancement global, calculé sur les articles encore attendus. */
export function checkoutProgress(orders: { status: string }[]) {
  const active = orders.filter((order) => !DROPPED.has(order.status));
  const received = active.filter((order) => DONE.has(order.status)).length;
  return {
    total: active.length,
    received,
    status: active.length === 0 ? "CANCELLED" : received === active.length ? "COMPLETED" : received > 0 ? "PARTIAL" : "PENDING",
  } as const;
}
