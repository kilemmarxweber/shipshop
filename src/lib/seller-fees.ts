import type { Prisma } from "@/generated/prisma/client";
import { parseCurrency, shopFxRates } from "@/lib/money";
import {
  creatorFeeCents,
  saleFeeBpsForMonthlyGmvUsd,
  saleFeeCents,
  vendorNetCents,
} from "@/lib/platform-fee-math";
import { getPlatformFeeSettings } from "@/lib/platform-fees";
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
  product: { currency: string; creatorCommissionBps: number };
  shop: Parameters<typeof shopFxRates>[0];
};

/** Taux de la boutique : palier de ses ventes du mois, hors remise de promotion. */
async function shopRate(tx: Tx, shopId: string) {
  const settings = await getPlatformFeeSettings();
  const monthlyGmvUsd = await shopMonthGmvUsdCents(tx, shopId);
  const volumeBps = saleFeeBpsForMonthlyGmvUsd(monthlyGmvUsd, settings.saleFeeBpsDefault);
  const rewardState = await tx.shopRewardState.findUnique({ where: { shopId } });
  return { settings, monthlyGmvUsd, volumeBps, rewardState };
}

export async function currentShopFeeBps(shopId: string) {
  const rate = await shopRate(prisma, shopId);
  return rewardFeeBps(rate.volumeBps, rate.rewardState, null).feeBps;
}

/**
 * Ce que ShipShop et le créateur retiennent sur une vente. Sert au paiement du
 * vendeur ET à ce qu'il voit avant la remise : les deux ne divergent pas.
 */
export async function quoteSellerFees(
  tx: Tx,
  order: FeeOrder,
  rates?: Map<string, Awaited<ReturnType<typeof shopRate>>>,
) {
  // Précommande d'une boutique vérifiée : déjà versée au paiement (avance).
  const advance =
    order.purchaseType === "SHIPDEAL" ? await activeAdvanceForOrder(tx, order.id) : null;
  const currency = parseCurrency(order.product.currency);
  const fx = shopFxRates(order.shop);
  let rate = rates?.get(order.shopId);
  if (!rate) {
    rate = await shopRate(tx, order.shopId);
    rates?.set(order.shopId, rate);
  }
  const { settings, monthlyGmvUsd, volumeBps, rewardState } = rate;
  const reward = rewardFeeBps(volumeBps, rewardState, order.promoTier);
  const feeBps = advance ? advance.feeBps : reward.feeBps;
  const creatorBps =
    !advance && order.attributedCreatorId && order.product.creatorCommissionBps > 0
      ? order.product.creatorCommissionBps
      : 0;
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
  const rates: Parameters<typeof quoteSellerFees>[2] = new Map();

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
      const quote = await quoteSellerFees(prisma, row, rates);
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
