import type { Prisma } from "@/generated/prisma/client";
import { parseCurrency, shopFxRates } from "@/lib/money";
import {
  creatorFeeCents,
  orderRateDate,
  saleFeeBpsForMonthlyGmvUsd,
  saleFeeCents,
  vendorNetCents,
} from "@/lib/platform-fee-math";
import { getPlatformFeeSettings, loadFeeRates } from "@/lib/platform-fees";
import { prisma } from "@/lib/prisma";
import { settlementStatus, type Settlement } from "@/lib/settlement";
import { activeAdvanceForOrder } from "@/lib/shipdeal-preorder/advance";
import { rewardFeeBps } from "@/lib/shiprewards/grant";
import { shopMonthGmvUsdCents } from "@/lib/shop-volume";

type Tx = Prisma.TransactionClient;

export type FeeOrder = {
  id: string;
  shopId: string;
  productCents: number;
  purchaseType: string;
  promoTier: string | null;
  attributedCreatorId: string | null;
  /** Taux du promoteur figé au paiement (null : commande d'avant le figeage). */
  creatorBps?: number | null;
  createdAt: Date;
  paidAt: Date | null;
  product: { currency: string; creatorCommissionBps: number };
  shop: Parameters<typeof shopFxRates>[0];
};

/** Ce qui fait baisser le taux de la boutique : ses ventes du mois et ses récompenses. */
async function shopStanding(tx: Tx, shopId: string) {
  const monthlyGmvUsd = await shopMonthGmvUsdCents(tx, shopId);
  const rewardState = await tx.shopRewardState.findUnique({ where: { shopId } });
  return { monthlyGmvUsd, rewardState };
}

/** Taux d'une vente faite aujourd'hui, hors remise de promotion. */
export async function currentShopFeeBps(shopId: string) {
  const settings = await getPlatformFeeSettings();
  const { monthlyGmvUsd, rewardState } = await shopStanding(prisma, shopId);
  const volumeBps = saleFeeBpsForMonthlyGmvUsd(monthlyGmvUsd, settings.saleFeeBpsDefault);
  return rewardFeeBps(volumeBps, rewardState, null).feeBps;
}

/**
 * Ce que Kuetu Shop et le créateur retiennent sur une vente. Sert au paiement du
 * vendeur ET à ce qu'il voit avant la remise : les deux ne divergent pas.
 * Taux réglé par l'équipe : celui du jour de la commande.
 */
export async function quoteSellerFees(
  tx: Tx,
  order: FeeOrder,
  standings?: Map<string, Awaited<ReturnType<typeof shopStanding>>>,
) {
  // Précommande d'une boutique vérifiée : déjà versée au paiement (avance).
  const advance =
    order.purchaseType === "SHIPDEAL" ? await activeAdvanceForOrder(tx, order.id) : null;
  const currency = parseCurrency(order.product.currency);
  const fx = shopFxRates(order.shop);
  let standing = standings?.get(order.shopId);
  if (!standing) {
    standing = await shopStanding(tx, order.shopId);
    standings?.set(order.shopId, standing);
  }
  const { monthlyGmvUsd, rewardState } = standing;
  const settings = (await loadFeeRates())(orderRateDate(order));
  const volumeBps = saleFeeBpsForMonthlyGmvUsd(monthlyGmvUsd, settings.saleFeeBpsDefault);
  const reward = rewardFeeBps(volumeBps, rewardState, order.promoTier);
  const feeBps = advance ? advance.feeBps : reward.feeBps;
  // Taux figé à la vente ; ancien taux du produit pour les commandes d'avant.
  const creatorBps =
    !advance && order.attributedCreatorId ? Math.max(0, order.creatorBps ?? order.product.creatorCommissionBps) : 0;
  return {
    advance,
    currency,
    fx,
    feeBps,
    rewardState,
    consumeGrant: advance ? false : reward.consumeGrant,
    fee: advance
      ? advance.feeCents
      : saleFeeCents(order.productCents, currency, fx, monthlyGmvUsd, feeBps, settings.saleFeeBpsDefault),
    creatorFee: creatorFeeCents(order.productCents, creatorBps),
    creditCents: advance
      ? advance.netCents
      : vendorNetCents(order.productCents, currency, fx, monthlyGmvUsd, creatorBps, feeBps, settings.saleFeeBpsDefault),
  };
}

/**
 * Ajoute le règlement à des commandes envoyées à la boutique. Les champs
 * `saleFee*` sont remplis aussi avant la remise (base : 0) pour que les apps
 * déjà installées n'affichent plus un net égal au prix.
 */
export async function withSettlements<T extends { id: string }>(orders: T[]) {
  if (!orders.length) return [] as (T & { settlement: Settlement | null })[];
  const ids = orders.map((order) => order.id);
  const [rows, refunds] = await Promise.all([
    prisma.order.findMany({
      where: { id: { in: ids } },
      select: {
        id: true,
        shopId: true,
        status: true,
        productCents: true,
        purchaseType: true,
        promoTier: true,
        attributedCreatorId: true,
        creatorBps: true,
        createdAt: true,
        paidAt: true,
        escrowReleasedAt: true,
        saleFeeCents: true,
        saleFeeBps: true,
        creatorFeeCents: true,
        product: { select: { currency: true, creatorCommissionBps: true } },
        shop: { select: { fxCdfPerUsd: true, fxKwPerUsd: true } },
      },
    }),
    prisma.orderRefund.findMany({
      where: { orderId: { in: ids } },
      select: { orderId: true, status: true, sellerDueCents: true },
    }),
  ]);
  const byId = new Map(rows.map((row) => [row.id, row]));
  const refundOf = new Map(refunds.map((refund) => [refund.orderId, refund]));
  const standings: Parameters<typeof quoteSellerFees>[2] = new Map();

  const result: (T & { settlement: Settlement | null })[] = [];
  for (const order of orders) {
    const row = byId.get(order.id);
    if (!row) {
      result.push({ ...order, settlement: null });
      continue;
    }
    const refund = refundOf.get(row.id);
    const released = Boolean(row.escrowReleasedAt);
    let fees = { bps: row.saleFeeBps, fee: row.saleFeeCents, creator: row.creatorFeeCents, advanced: false };
    const dropped = !released && (row.status === "CANCELLED" || row.status === "REFUNDED");
    if (dropped) {
      fees = { ...fees, fee: 0, creator: 0 };
    } else if (!released) {
      const quote = await quoteSellerFees(prisma, row, standings);
      fees = { bps: quote.feeBps, fee: quote.fee, creator: quote.creatorFee, advanced: Boolean(quote.advance) };
    }
    const status = settlementStatus({
      orderStatus: row.status,
      released: released || fees.advanced,
      refundStatus: refund?.status,
    });
    result.push({
      ...order,
      saleFeeCents: fees.fee,
      saleFeeBps: fees.bps,
      creatorFeeCents: fees.creator,
      settlement: {
        currency: parseCurrency(row.product.currency),
        grossCents: row.productCents,
        feeBps: fees.bps,
        commissionCents: fees.fee,
        creatorCents: fees.creator,
        netCents: dropped ? 0 : Math.max(0, row.productCents - fees.fee - fees.creator),
        status,
        estimated: status === "pending",
        returnCents: refund?.sellerDueCents ?? 0,
      },
    });
  }
  return result;
}
