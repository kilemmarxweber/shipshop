import { randomInt } from "node:crypto";
import type { Prisma } from "@/generated/prisma/client";
import { buildHandoverQrPayload, parseHandoverQrPayload } from "@/lib/handover";
import { prisma } from "@/lib/prisma";
import { isUniqueConflict } from "@/lib/payments/idempotent-op";

type Tx = Prisma.TransactionClient;

const CLOSED = [
  "DELIVERED",
  "PICKED_UP",
  "CANCELLED",
  "REFUNDED",
  "FAILED",
] as const;

function pickupCode() {
  // Aléa cryptographique : le code vaut preuve de remise, il ne se devine pas.
  const part = randomInt(36 ** 6).toString(36).padStart(6, "0").toUpperCase();
  return `CS-${part}`;
}


export async function createShopHandover(
  tx: Tx,
  buyerId: string,
  shopId: string,
) {
  let lastError: unknown;
  for (let attempt = 0; attempt < 6; attempt++) {
    const code = pickupCode();
    try {
      const created = await tx.shopHandover.create({
        data: {
          buyerId,
          shopId,
          code,
          qrPayload: "{}",
        },
      });
      const qrPayload = JSON.stringify({
        v: 2,
        g: created.id,
        c: code,
        s: shopId,
      });
      return tx.shopHandover.update({
        where: { id: created.id },
        data: { qrPayload },
      });
    } catch (error) {
      lastError = error;
      if (!isUniqueConflict(error)) throw error;
    }
  }
  throw lastError instanceof Error
    ? lastError
    : new Error("Impossible de créer le reçu boutique");
}

export async function maybeCompleteShopHandover(
  tx: Tx,
  handoverId?: string | null,
) {
  if (!handoverId) return null;
  const stillToHandOver = await tx.order.count({
    where: {
      handoverId,
      status: { notIn: [...CLOSED] },
      pickupReceipt: { is: { scannedAt: null } },
    },
  });
  if (stillToHandOver > 0) return null;
  return tx.shopHandover.update({
    where: { id: handoverId },
    data: { completedAt: new Date() },
  });
}

/** Anciens tickets partageaient le QR boutique : chaque article a le sien. */
export async function ensureOrderItemQr(input: {
  orderId: string;
  shopId: string;
  pickupReceipt: {
    id: string;
    code: string;
    qrPayload: string;
    scannedAt: Date | null;
  } | null;
}) {
  const rec = input.pickupReceipt;
  if (!rec || rec.scannedAt) return rec;
  const parsed = parseHandoverQrPayload(rec.qrPayload);
  if (parsed?.v === 1 && parsed.o === input.orderId) return rec;
  return prisma.pickupReceipt.update({
    where: { id: rec.id },
    data: {
      qrPayload: buildHandoverQrPayload({
        orderId: input.orderId,
        code: rec.code,
        shopId: input.shopId,
      }),
    },
  });
}
