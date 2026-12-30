/**
 * Remboursements en attente de l'argent du vendeur.
 *
 * Trois origines, mêmes règles (délai, blocages, suspension) :
 * - l'avance d'une précommande annulée (ShipDeal 2.0, ci-dessous) ;
 * - un remboursement après remise décidé par l'équipe Kwetu Shop
 *   (`OrderRefund`, voir `src/lib/order-refund.ts`) ;
 * - le transport d'un colis annulé avant son départ (`src/lib/shipments/money.ts`).
 *
 * Une boutique vérifiée reçoit le prix net d'une précommande dès le
 * paiement (`advance.ts`). Si elle annule (ou accepte une annulation) alors
 * que son portefeuille ne couvre plus cette avance :
 *
 * 1. l'annulation est enregistrée et l'acheteur prévenu : son remboursement
 *    est en attente (`refundDueAt`) ;
 * 2. le vendeur a `SHIPDEAL_REFUND_DUE_DAYS` jours (7 par défaut) pour
 *    recharger son portefeuille ; d'ici là ses retraits, transferts et
 *    nouvelles précommandes sont bloqués ;
 * 3. dès que le portefeuille couvre l'avance, l'acheteur est remboursé
 *    automatiquement (tâche `runRefundDueJob`) ;
 * 4. délai dépassé : les boutiques du vendeur sont suspendues
 *    (`isActive = false`, raison PREORDER_REFUND_OVERDUE), puis réactivées
 *    automatiquement quand plus aucun remboursement n'est en retard.
 *
 * N'importe ni service.ts ni checkout.ts.
 */
import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import { formatMoney, parseCurrency } from "@/lib/money";
import { CAN_REOPEN } from "@/lib/shop-open";
import { preorderError, type Tx } from "./core";

export const REFUND_OVERDUE_REASON = "PREORDER_REFUND_OVERDUE";
const DEFAULT_DAYS = 7;
const DAY_MS = 24 * 3600 * 1000;

type Db = PrismaClient | Prisma.TransactionClient;

/** Délai laissé au vendeur pour rendre l'avance (jours, 1 à 60). */
export function refundDueDays() {
  const n = Number(process.env.SHIPDEAL_REFUND_DUE_DAYS);
  return Number.isFinite(n) && n >= 1 && n <= 60 ? Math.floor(n) : DEFAULT_DAYS;
}

export function refundDueDeadlineFrom(from: Date) {
  return new Date(from.getTime() + refundDueDays() * DAY_MS);
}

/** Précommandes annulées dont le remboursement attend l'avance de ce vendeur. */
export function refundDueWhere(ownerUserId: string): Prisma.ShipDealWhereInput {
  return {
    mode: "PREORDER",
    refundDueAt: { not: null },
    stage: { in: ["CANCELLED", "UNAVAILABLE"] },
    shop: { ownerUserId },
  };
}

/** Remboursements après remise qui attendent l'argent de ce vendeur. */
export function orderRefundDueWhere(ownerUserId: string): Prisma.OrderRefundWhereInput {
  return { sellerUserId: ownerUserId, status: "PENDING_FUNDS" };
}

/** Transports de colis annulés qui attendent l'argent de ce vendeur. */
export function transportRefundDueWhere(ownerUserId: string): Prisma.ShipmentQuoteWhereInput {
  return { sellerUserId: ownerUserId, status: "REFUND_DUE" };
}

/** jj/mm/aaaa (neutre, comme les notifications). */
function day(date: Date) {
  const d = String(date.getUTCDate()).padStart(2, "0");
  const m = String(date.getUTCMonth() + 1).padStart(2, "0");
  return `${d}/${m}/${date.getUTCFullYear()}`;
}

/** Montants dus par devise + échéance la plus proche. */
export async function loadRefundDue(db: Db, ownerUserId: string) {
  const orders = await db.orderRefund.findMany({
    where: orderRefundDueWhere(ownerUserId),
    orderBy: { createdAt: "asc" },
    select: {
      id: true,
      orderId: true,
      currency: true,
      sellerDueCents: true,
      dueDeadline: true,
      suspendedAt: true,
      order: { select: { product: { select: { title: true } } } },
    },
  });
  const transports = await db.shipmentQuote.findMany({
    where: transportRefundDueWhere(ownerUserId),
    orderBy: { refundDueAt: "asc" },
    select: {
      id: true,
      currency: true,
      dueCents: true,
      refundDeadline: true,
      suspendedAt: true,
      shipment: {
        select: {
          handover: {
            select: {
              orders: {
                take: 1,
                orderBy: { createdAt: "asc" },
                select: { id: true, product: { select: { title: true } } },
              },
            },
          },
        },
      },
    },
  });
  const rows = await db.shipDeal.findMany({
    where: refundDueWhere(ownerUserId),
    orderBy: { refundDueAt: "asc" },
    select: {
      id: true,
      currency: true,
      sellerAdvanceCents: true,
      refundDueDeadline: true,
    },
  });
  const byCurrency = new Map<string, number>();
  let deadline: Date | null = null;
  for (const row of rows) {
    const code = parseCurrency(row.currency);
    byCurrency.set(code, (byCurrency.get(code) ?? 0) + (row.sellerAdvanceCents ?? 0));
    if (row.refundDueDeadline && (!deadline || row.refundDueDeadline < deadline)) {
      deadline = row.refundDueDeadline;
    }
  }
  for (const row of orders) {
    const code = parseCurrency(row.currency);
    byCurrency.set(code, (byCurrency.get(code) ?? 0) + row.sellerDueCents);
    if (row.dueDeadline && (!deadline || row.dueDeadline < deadline)) {
      deadline = row.dueDeadline;
    }
  }
  for (const row of transports) {
    const code = parseCurrency(row.currency);
    byCurrency.set(code, (byCurrency.get(code) ?? 0) + row.dueCents);
    if (row.refundDeadline && (!deadline || row.refundDeadline < deadline)) {
      deadline = row.refundDeadline;
    }
  }
  return {
    count: rows.length + orders.length + transports.length,
    dealIds: rows.map((row) => row.id),
    orders: [
      ...orders.map((row) => ({
        id: row.id,
        orderId: row.orderId,
        title: row.order.product.title,
        currency: parseCurrency(row.currency),
        cents: row.sellerDueCents,
        deadline: row.dueDeadline,
        suspended: Boolean(row.suspendedAt),
      })),
      ...transports.map((row) => ({
        id: row.id,
        orderId: row.shipment.handover.orders[0]?.id ?? "",
        title: `Transport · ${row.shipment.handover.orders[0]?.product.title ?? "colis"}`,
        currency: parseCurrency(row.currency),
        cents: row.dueCents,
        deadline: row.refundDeadline,
        suspended: Boolean(row.suspendedAt),
      })),
    ],
    amounts: [...byCurrency.entries()].map(([currency, cents]) => ({ currency, cents })),
    deadline,
  };
}

/**
 * Message de blocage (retraits, transferts, nouvelles précommandes) tant
 * qu'un remboursement attend l'avance de ce vendeur ; null sinon.
 */
export async function refundDueBlockMessage(db: Db, ownerUserId: string) {
  const due = await loadRefundDue(db, ownerUserId);
  if (!due.count) return null;
  const total = due.amounts.map((a) => formatMoney(a.cents, a.currency)).join(" + ");
  const when = due.deadline ? ` avant le ${day(due.deadline)}` : "";
  return `Remboursement client en attente : il faut ${total} sur votre portefeuille${when} pour rembourser vos acheteurs. D'ici là, retraits, transferts et nouvelles précommandes sont bloqués ; passé ce délai, vos boutiques sont suspendues.`;
}

export async function assertNoRefundDue(
  db: Db,
  ownerUserId: string | null | undefined,
  audience: "seller" | "buyer" = "seller",
) {
  if (!ownerUserId) return;
  const message = await refundDueBlockMessage(db, ownerUserId);
  if (!message) return;
  throw preorderError(
    audience === "seller"
      ? message
      : "Cette boutique ne peut pas encaisser de précommande pour le moment. Réessayez plus tard ou contactez-la.",
    "REFUND_DUE",
    409,
  );
}

/** Suspend les boutiques actives du vendeur (délai dépassé). */
export async function suspendSellerShops(tx: Tx, ownerUserId: string, now = new Date()) {
  const result = await tx.shop.updateMany({
    where: { ownerUserId, isActive: true },
    data: { isActive: false, suspendedAt: now, suspendedReason: REFUND_OVERDUE_REASON },
  });
  return result.count;
}

/**
 * Réactive les boutiques suspendues pour remboursement en retard quand
 * plus aucun remboursement de ce vendeur n'a dépassé son délai.
 */
export async function reactivateSellerShopsIfClear(tx: Tx, ownerUserId: string, now = new Date()) {
  const overdue = await tx.shipDeal.count({
    where: { ...refundDueWhere(ownerUserId), refundDueDeadline: { lt: now } },
  });
  if (overdue > 0) return 0;
  const overdueOrders = await tx.orderRefund.count({
    where: { ...orderRefundDueWhere(ownerUserId), dueDeadline: { lt: now } },
  });
  if (overdueOrders > 0) return 0;
  const overdueTransports = await tx.shipmentQuote.count({
    where: { ...transportRefundDueWhere(ownerUserId), refundDeadline: { lt: now } },
  });
  if (overdueTransports > 0) return 0;
  const result = await tx.shop.updateMany({
    where: { ownerUserId, isActive: false, suspendedReason: REFUND_OVERDUE_REASON, ...CAN_REOPEN },
    data: { isActive: true, suspendedAt: null, suspendedReason: null },
  });
  return result.count;
}
