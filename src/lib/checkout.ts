import { authorizeSpend } from "@/lib/security/wallet-pin/spend";
import { ORDER_COURIER_SELECT } from "@/lib/order-privacy";
import type { FulfillmentType, Prisma, TransportMode } from "@/generated/prisma/client";
import { randomUUID } from "node:crypto";
import { quoteSellerFees } from "@/lib/seller-fees";
import { composeAddress } from "@/lib/address";
import { creditCompanyDelivery } from "@/lib/company-wallet/ledger";
import { recordFunnelEvent } from "@/lib/commerce-funnel";
import { findBestCourier } from "@/lib/courier-match";
import { courierNote } from "@/lib/delivery/event-note";
import { attachOrderToMission, type MissionStop } from "@/lib/delivery/mission";
import type { MissionOption } from "@/lib/delivery/mission-plan";
import { buildHandoverQrPayload } from "@/lib/handover";
import { isOwnProduct, OWN_PRODUCT_MESSAGE, TEAM_PRODUCT_MESSAGE } from "@/lib/own-product";
import {
    APP_CURRENCIES,
    fromUsdCents,
    parseCurrency,
    shopFxRates,
    deliveryCents,
    toUsdCents,
    usdCentsNeeded,
    walletCents,
    walletEquivalentCents,
    type AppCurrency,
} from "@/lib/money";
import {
    buildVendorCancelMessage,
    CANCEL_REASONS,
    isOrderCancellable,
    type CancelReasonCode,
} from "@/lib/order-cancel";
import { lockWallet } from "@/lib/payments/ledger";
import { PURCHASE_PROVIDER } from "@/lib/payments/rails";
import {
    courierNetCents,
    loadFeeRates,
    orderRateDate,
    refundProductCents,
    shippingFeeCents,
    shouldRefundShipping,
} from "@/lib/platform-fees";
import { creditTreasury } from "@/lib/platform-ledger";
import { resolveCity } from "@/lib/geo/cities";
import { lockForCancel, onOrderCancelled } from "@/lib/shipments/money";
import { chooseMode, openShipment, planDelivery } from "@/lib/shipments/plan";
import { grantShipCashOnEscrow } from "@/lib/shiprewards/grant";
import {
    createShopHandover,
    maybeCompleteShopHandover,
} from "@/lib/shop-handover";
import {
    activeAdvanceForOrder,
    reclaimSellerAdvance,
} from "@/lib/shipdeal-preorder/advance";
import {
    onShipDealOrderRefunded,
    onShipDealOrderSettled,
} from "@/lib/shipdeal-preorder/settle";
import type { TransportEstimate } from "@/lib/transport/service";
import { variantKey } from "@/lib/shipdeal-preorder/variant";
import { variantUnitPrice } from "@/lib/variants/variants";
import { cleanBuyerNote, pickOptions } from "@/lib/options/options";
import { expireDueLots, returnOrderLots, takeFromLots } from "@/lib/lots/lots.server";
import { loadOptionGroups } from "@/lib/options/options.server";
import { restock, takeStock } from "@/lib/variants/variants.server";
import { isShopTeamMember } from "@/lib/shop-access";
import { isShopOpen, SHOP_NOT_SELLING_MESSAGE, TYPE_ACTIVE } from "@/lib/shop-open";
import { attributeSale } from "@/lib/creator/creator.server";
import { roleCan } from "@/lib/business/roles";

/** Article à variantes acheté sans variante, ou variante supprimée. */
const VARIANT_REQUIRED_MESSAGE = "Choisis une couleur et une taille disponibles";
import { applyBucketDelta, drainBucketsData } from "@/lib/wallet-buckets";

type Tx = Prisma.TransactionClient;

export type InsufficientFundsError = Error & {
  code: "INSUFFICIENT_FUNDS";
  needed: number;
  balance: number;
};

export function isInsufficientFunds(
  error: unknown,
): error is InsufficientFundsError {
  if (!(error instanceof Error)) return false;
  if ((error as InsufficientFundsError).code === "INSUFFICIENT_FUNDS") {
    return true;
  }
  return /solde insuffisant/i.test(error.message);
}

export type PurchaseFulfillment = {
  fulfillmentType: FulfillmentType;
  /** Ville du référentiel ; à défaut, retrouvée par son nom. */
  deliveryCityId?: string | null;
  deliveryCity?: string | null;
  deliveryAddress?: string | null;
  deliveryCommune?: string | null;
  deliveryQuartier?: string | null;
  deliveryAvenue?: string | null;
  deliveryParcelle?: string | null;
  deliveryLat?: number | null;
  deliveryLng?: number | null;
  contactPhone?: string | null;
  optionColor?: string | null;
  optionSize?: string | null;
  /** Options choisies (accompagnements, suppléments) : prix relus sur le serveur. */
  optionIds?: readonly string[] | null;
  /** Instructions du client pour la boutique (« sans piment »). */
  buyerNote?: string | null;
  /** Envoi vers une autre ville : moyen choisi. Le transport se paie après la pesée. */
  transportMode?: TransportMode | null;
  /** Aucune route ouverte : l'acheteur accepte un prix proposé par la boutique. */
  transportOnQuote?: boolean;
};

export type PurchaseOpts = {
  handoverId?: string;
  skipShippingQuote?: boolean;
  /** Mission calculée pour tout le panier : prix, société et livreur déjà fixés. */
  mission?: MissionOption;
  shippingCents?: number;
  /**
   * Ancien champ envoyé par le site : ignoré. ShopCreator attribue la vente au
   * serveur (dernier lien de promoteur ouvert, src/lib/creator/creator.server.ts).
   */
  attributedCreatorId?: string | null;
  checkoutId?: string;
  paymentRef?: string;
  /**
   * Montant produit (ligne) figé côté serveur — ex. ShipDeal.
   * Ne lit / ne mut jamais Product.priceCents.
   */
  productCentsOverride?: number;
  /** Unités à débiter du stock (défaut 1). */
  quantity?: number;
  /** Prix catalogue figé pour compareAt (affichage), sans toucher au produit. */
  compareAtCentsOverride?: number | null;
  /** Désactive la copie des promos catalogue sur la commande. */
  skipCatalogPromo?: boolean;
  /** Article acheté tel que proposé (offre « Je cherche ») : sans choix d'options. */
  skipOptions?: boolean;
};

/**
 * Débite le solde acheteur dans la monnaie de la boutique, en convertissant
 * au besoin depuis ses autres poches (USD / CDF / KW, taux boutique), puis
 * écrit la ligne PURCHASE. Partagé par l'achat classique et la précommande
 * ShipDeal : même verrou, mêmes conversions, même contrôle de doublon.
 */
export async function debitBuyerWallet(
  tx: Tx,
  input: {
    buyerId: string;
    currency: AppCurrency;
    shopFx: ReturnType<typeof shopFxRates>;
    totalCents: number;
    /** Référence des lignes de conversion (FX-…) */
    fxRef: string;
    paymentRef: string;
    metadata: Prisma.InputJsonObject;
  },
) {
  const { buyerId, currency, shopFx, totalCents } = input;
  if (totalCents > 0) await authorizeSpend(tx, buyerId, currency, totalCents);
  const walletRow = await tx.wallet.findUnique({
    where: { userId: buyerId },
  });
  if (!walletRow) throw new Error("Portefeuille introuvable");
  await lockWallet(tx, walletRow.id);
  const wallet = await tx.wallet.findUnique({ where: { id: walletRow.id } });
  if (!wallet) throw new Error("Portefeuille introuvable");

  const pockets: Record<AppCurrency, number> = {
    USD: walletCents(wallet, "USD"),
    CDF: walletCents(wallet, "CDF"),
    KW: walletCents(wallet, "KW"),
  };
  const conversions: {
    from: AppCurrency;
    fromCents: number;
    to: AppCurrency;
    toCents: number;
    usdCents: number;
  }[] = [];

  let remaining = Math.max(0, totalCents - pockets[currency]);
  if (remaining > 0) {
    const sources = APP_CURRENCIES.filter((code) => code !== currency);
    for (const src of sources) {
      if (remaining <= 0) break;
      const have = pockets[src];
      if (have <= 0) continue;
      const needUsd = usdCentsNeeded(remaining, currency, shopFx);
      const haveUsd = toUsdCents(have, src, shopFx);
      const takeUsd = Math.min(needUsd, haveUsd);
      if (takeUsd <= 0) continue;
      const fromCents = fromUsdCents(takeUsd, src, shopFx);
      const toCents = fromUsdCents(takeUsd, currency, shopFx);
      if (fromCents <= 0 || toCents <= 0) continue;
      pockets[src] -= fromCents;
      pockets[currency] += toCents;
      remaining = Math.max(0, remaining - toCents);
      conversions.push({
        from: src,
        fromCents,
        to: currency,
        toCents,
        usdCents: takeUsd,
      });
    }
  }

  if (pockets[currency] < totalCents) {
    const err = new Error("Solde insuffisant") as InsufficientFundsError;
    err.code = "INSUFFICIENT_FUNDS";
    err.needed = totalCents;
    err.balance = walletEquivalentCents(wallet, currency, shopFx);
    throw err;
  }

  for (const fx of conversions) {
    await tx.walletTransaction.create({
      data: {
        walletId: wallet.id,
        type: "ADJUSTMENT",
        amountCents: -fx.fromCents,
        currency: fx.from,
        balanceAfterCents: pockets[fx.from],
        provider: "INTERNAL",
        status: "SUCCESS",
        reference: input.fxRef,
        metadata: {
          fx: true,
          from: fx.from,
          to: fx.to,
          fromCents: fx.fromCents,
          toCents: fx.toCents,
          usdCents: fx.usdCents,
          cdfPerUsd: shopFx.cdfPerUsd,
          kwPerUsd: shopFx.kwPerUsd,
        },
      },
    });
    await tx.walletTransaction.create({
      data: {
        walletId: wallet.id,
        type: "ADJUSTMENT",
        amountCents: fx.toCents,
        currency: fx.to,
        balanceAfterCents: pockets[fx.to],
        provider: "INTERNAL",
        status: "SUCCESS",
        reference: input.fxRef,
        metadata: {
          fx: true,
          from: fx.from,
          to: fx.to,
          fromCents: fx.fromCents,
          toCents: fx.toCents,
          usdCents: fx.usdCents,
          cdfPerUsd: shopFx.cdfPerUsd,
          kwPerUsd: shopFx.kwPerUsd,
        },
      },
    });
  }

  pockets[currency] -= totalCents;
  const newBalance = pockets[currency];

  const originalPockets: Record<AppCurrency, number> = {
    USD: walletCents(wallet, "USD"),
    CDF: walletCents(wallet, "CDF"),
    KW: walletCents(wallet, "KW"),
  };
  let bucketData: Record<string, number> = {};
  let working = { ...wallet };
  for (const code of APP_CURRENCIES) {
    const delta = originalPockets[code] - pockets[code];
    if (delta > 0) {
      try {
        bucketData = {
          ...bucketData,
          ...drainBucketsData(working, code, delta),
        };
      } catch {
        const err = new Error("Solde insuffisant") as InsufficientFundsError;
        err.code = "INSUFFICIENT_FUNDS";
        err.needed = totalCents;
        err.balance = walletEquivalentCents(wallet, currency, shopFx);
        throw err;
      }
      working = { ...working, ...bucketData };
    } else if (delta < 0) {
      const credit = applyBucketDelta(working, code, -delta, "BUYER");
      bucketData = {
        ...bucketData,
        ...(Object.fromEntries(
          Object.entries(credit).filter(
            ([, value]) => typeof value === "number",
          ),
        ) as Record<string, number>),
      };
      working = { ...working, ...bucketData };
    }
  }

  await tx.wallet.update({
    where: { id: wallet.id },
    data: {
      usdCents: pockets.USD,
      cdfCents: pockets.CDF,
      kwCents: pockets.KW,
      balanceCents: pockets.USD,
      ...bucketData,
    },
  });

  const alreadyPaid = await tx.walletTransaction.findFirst({
    where: { reference: input.paymentRef, status: "SUCCESS", type: "PURCHASE" },
  });
  if (alreadyPaid) {
    throw new Error("Paiement déjà enregistré");
  }
  const purchaseTxn = await tx.walletTransaction.create({
    data: {
      walletId: wallet.id,
      type: "PURCHASE",
      amountCents: -totalCents,
      currency,
      balanceAfterCents: newBalance,
      provider: PURCHASE_PROVIDER,
      status: "SUCCESS",
      reference: input.paymentRef,
      metadata: {
        ...input.metadata,
        fx: conversions,
        cdfPerUsd: shopFx.cdfPerUsd,
        kwPerUsd: shopFx.kwPerUsd,
      },
    },
  });
  return { newBalance, purchaseTxn, conversions };
}

/** Débite le solde interne (jamais CinetPay) et crée la commande. */
export async function purchaseProduct(
  tx: Tx,
  buyerId: string,
  productId: string,
  fulfillment: PurchaseFulfillment,
  opts?: PurchaseOpts,
) {
  // Suivi par lot : les lots périmés sortent de la vente avant de lire le stock.
  const tracked = await tx.product.findUnique({ where: { id: productId }, select: { lotTracking: true } });
  if (tracked?.lotTracking) await expireDueLots(tx, productId);
  const product = await tx.product.findUnique({
    where: { id: productId },
    include: { shop: { include: { businessType: TYPE_ACTIVE } } },
  });
  if (!product) {
    throw new Error("Produit indisponible");
  }
  if (!isShopOpen(product.shop)) {
    throw new Error(SHOP_NOT_SELLING_MESSAGE);
  }

  if (!fulfillment.contactPhone?.trim()) {
    throw new Error("Numéro de contact obligatoire");
  }

  const buyQty = Math.max(1, Math.floor(opts?.quantity ?? 1));
  if (product.quantity < buyQty || product.status !== "ACTIVE") {
    throw new Error("Produit indisponible");
  }
  // Article à variantes : la variante choisie fixe le prix et le stock.
  const variantCount = await tx.productVariant.count({ where: { productId: product.id } });
  const pickedKey = variantKey(fulfillment.optionColor, fulfillment.optionSize);
  const variant =
    variantCount && pickedKey
      ? await tx.productVariant.findUnique({
          where: { productId_variantKey: { productId: product.id, variantKey: pickedKey } },
        })
      : null;
  if (variantCount && !variant) {
    throw new Error(VARIANT_REQUIRED_MESSAGE);
  }
  if (variant && variant.quantity < buyQty) {
    throw new Error("Cette variante n’est plus disponible");
  }
  // Options : vérifiées et chiffrées ici. Prix figé (ShipDeal, offre « Je
  // cherche ») : le montant convenu est final, sans supplément.
  const options =
    opts?.productCentsOverride != null || opts?.skipOptions
      ? { picked: [], optionsCents: 0 }
      : pickOptions(await loadOptionGroups(tx, product.id), fulfillment.optionIds);
  if (isOwnProduct(product.shop.ownerUserId, buyerId)) {
    throw new Error(OWN_PRODUCT_MESSAGE);
  }
  // Équipier de la boutique : pas d'achat chez soi (ventes fictives, ShipRewards).
  if (await isShopTeamMember(tx, product.shopId, buyerId)) {
    throw new Error(TEAM_PRODUCT_MESSAGE);
  }
  if (
    opts?.productCentsOverride != null &&
    (!Number.isFinite(opts.productCentsOverride) ||
      opts.productCentsOverride < 0)
  ) {
    throw new Error("Montant produit invalide");
  }

  let shippingCents = 0;
  let distanceKm: number | null = null;
  let zoneId: string | null = null;
  let deliveryLat = fulfillment.deliveryLat ?? null;
  let deliveryLng = fulfillment.deliveryLng ?? null;
  let courierId: string | null = null;
  let deliveryCompanyId: string | null = null;
  /** Article suivant du même colis : la mission du premier. */
  let missionId: string | null = null;
  /** Mission à créer avec cette commande (ou à compléter, si le panier l'a prévue). */
  let mission: {
    id: string;
    cityId: string | null;
    stops: MissionStop[];
    distanceKm: number | null;
    etaMinutes: number | null;
  } | null = null;
  let courierDistanceKm: number | null = null;
  let etaMinutes: number | null = null;
  let etaAt: Date | null = null;
  let initialStatus: "PAID" | "ASSIGNED" | "READY_FOR_PICKUP" = "PAID";
  const deliveryCity = fulfillment.deliveryCity?.trim() || null;
  let deliveryAddress = fulfillment.deliveryAddress?.trim() || null;
  let deliveryCommune = fulfillment.deliveryCommune?.trim() || null;
  const deliveryQuartier = fulfillment.deliveryQuartier?.trim() || null;
  const deliveryAvenue = fulfillment.deliveryAvenue?.trim() || null;
  const deliveryParcelle = fulfillment.deliveryParcelle?.trim() || null;
  let deliveryCityId: string | null = null;
  let autoCourierNote: string | null = null;
  let trip: { estimate: TransportEstimate; mode: TransportMode } | null = null;

  if (opts?.skipShippingQuote) {
    shippingCents = opts.shippingCents ?? 0;
  }

  if (fulfillment.fulfillmentType === "DELIVERY") {
    if (!deliveryCity) {
      throw new Error("Ville de livraison obligatoire");
    }
    deliveryAddress = composeAddress({
      city: deliveryCity,
      commune: deliveryCommune,
      quartier: deliveryQuartier,
      avenue: deliveryAvenue,
      parcelle: deliveryParcelle,
    });
    const plan = opts?.skipShippingQuote
      ? null
      : opts?.mission
        ? { local: opts.mission.quote, trip: null }
        : await planDelivery({
          shopId: product.shopId,
          buyerId,
          cityId: fulfillment.deliveryCityId,
          city: deliveryCity,
          commune: deliveryCommune,
          lat: fulfillment.deliveryLat,
          lng: fulfillment.deliveryLng,
        }, null, fulfillment.transportOnQuote);
    if (plan?.trip) {
      // Autre ville : ni zone ni livreur local. La boutique pèse le colis, puis
      // le client accepte et paie le transport (lib/shipments).
      if (!product.shop.ownerUserId) {
        throw new Error("Ce Business ne peut pas encore envoyer de colis vers une autre ville");
      }
      trip = { estimate: plan.trip, mode: chooseMode(plan.trip, fulfillment.transportMode) };
      deliveryCityId = plan.trip.to.id;
      distanceKm = plan.trip.distanceKm;
    } else if (plan?.local) {
      const quote = plan.local;
      shippingCents = deliveryCents(
        opts?.mission ? opts.mission.shippingUsdCents : quote.shippingCents,
        product.currency,
        product.shop,
      );
      distanceKm = quote.distanceKm;
      zoneId = quote.zoneId;
      deliveryCityId = quote.cityId;
      deliveryLat = quote.destLat;
      deliveryLng = quote.destLng;
      if (!deliveryCommune && quote.commune) {
        deliveryCommune = quote.commune;
      }

      deliveryCompanyId = opts?.mission ? opts.mission.companyId : (quote.deliveryCompanyId ?? null);

      // Auto-livreur : plus proche + disponible, chez celui dont le tarif est facturé
      const proposal = opts?.mission ? opts.mission.courier : await findBestCourier({
        destLat: deliveryLat,
        destLng: deliveryLng,
        commune: deliveryCommune,
        remoteZone: quote.kind === "REMOTE",
        shopId: product.shopId,
        zoneId: quote.zoneId,
        companyId: deliveryCompanyId,
        shopOnly: quote.provider === "SHOP",
      });
      if (proposal) {
        courierId = proposal.courier.id;
        courierDistanceKm = proposal.eta.distanceKm;
        etaMinutes = proposal.eta.etaMinutes;
        etaAt = proposal.eta.etaAt;
        initialStatus = "ASSIGNED";
        autoCourierNote = courierNote(proposal.courier.name);
      }
      mission = opts?.mission
        ? opts.mission
        : {
            id: randomUUID(),
            cityId: quote.cityId,
            stops: [{ shopId: product.shopId, name: product.shop.name, lat: quote.shopLat, lng: quote.shopLng }],
            distanceKm: quote.distanceKm,
            etaMinutes,
          };
    } else {
      // Article suivant du même colis : même zone, même livreur et même délai
      // que le premier. Le transport reste facturé une seule fois.
      // (Colis pour une autre ville : le premier n'a ni zone ni livreur.)
      const sibling = opts?.handoverId
        ? await tx.order.findFirst({
            where: { handoverId: opts.handoverId, buyerId, fulfillmentType: "DELIVERY", zoneId: { not: null } },
            orderBy: { createdAt: "asc" },
          })
        : null;
      if (sibling) {
        zoneId = sibling.zoneId;
        deliveryCityId = sibling.deliveryCityId;
        deliveryCommune = sibling.deliveryCommune;
        deliveryLat = sibling.deliveryLat;
        deliveryLng = sibling.deliveryLng;
        distanceKm = sibling.distanceKm;
        courierId = sibling.courierId;
        deliveryCompanyId = sibling.deliveryCompanyId;
        missionId = sibling.missionId;
        courierDistanceKm = sibling.courierDistanceKm;
        etaMinutes = sibling.etaMinutes;
        etaAt = sibling.etaAt;
        if (courierId) {
          initialStatus = "ASSIGNED";
          autoCourierNote = "Même colis : même livreur que le premier article";
        }
      } else {
        const city = await resolveCity({ cityId: fulfillment.deliveryCityId, name: deliveryCity });
        deliveryCityId = city?.id ?? null;
      }
    }
  } else {
    initialStatus = "READY_FOR_PICKUP";
  }

  // Prix figé par ShipDeal : jamais celui de la variante.
  const variantPrice = variant && opts?.productCentsOverride == null ? variantUnitPrice(product, variant) : null;
  // Supplément des options par unité ; la réduction ne s'applique qu'au prix de l'article.
  const productCents =
    opts?.productCentsOverride != null
      ? Math.floor(opts.productCentsOverride)
      : ((variantPrice?.priceCents ?? product.priceCents) + options.optionsCents) * buyQty;
  const totalCents = productCents + shippingCents;
  const currency = parseCurrency(product.currency);
  const shopFx = shopFxRates(product.shop);

  const paymentRef =
    opts?.paymentRef ??
    (opts?.checkoutId
      ? `PAY:${opts.checkoutId}:${product.id}:${Date.now()}`
      : `ORD-${product.id.slice(0, 8)}`);
  const { newBalance, purchaseTxn, conversions } = await debitBuyerWallet(tx, {
    buyerId,
    currency,
    shopFx,
    totalCents,
    fxRef: `FX-${product.id.slice(0, 8)}`,
    paymentRef,
    metadata: {
      productId: product.id,
      shopId: product.shopId,
      productCents,
      shippingCents,
      currency,
      fulfillmentType: fulfillment.fulfillmentType,
      escrow: true,
      checkoutId: opts?.checkoutId ?? null,
      optionColor: fulfillment.optionColor ?? null,
      optionSize: fulfillment.optionSize ?? null,
      optionIds: options.picked.map((option) => option.optionId),
    },
  });

  const handover = opts?.handoverId
    ? await tx.shopHandover.findUnique({ where: { id: opts.handoverId } })
    : await createShopHandover(tx, buyerId, product.shopId);
  if (!handover || handover.shopId !== product.shopId) {
    throw new Error("QR Business introuvable");
  }

  // ShopCreator : dernier promoteur ouvert dans les 7 jours, taux figé ici.
  // Prix négocié (ShipDeal, « Je cherche ») : pas de commission de lien.
  const creator =
    opts?.productCentsOverride == null && !opts?.skipOptions
      ? await attributeSale(tx, { buyerId, product })
      : null;

  const order = await tx.order.create({
    data: {
      buyerId,
      shopId: product.shopId,
      productId: product.id,
      productCents,
      quantity: buyQty,
      shippingCents,
      totalCents,
      amountCents: totalCents,
      fulfillmentType: fulfillment.fulfillmentType,
      deliveryCity,
      deliveryCityId,
      deliveryAddress,
      deliveryCommune,
      deliveryQuartier,
      deliveryAvenue,
      deliveryParcelle,
      deliveryLat,
      deliveryLng,
      contactPhone: fulfillment.contactPhone.trim(),
      optionColor: fulfillment.optionColor?.trim() || null,
      optionSize: fulfillment.optionSize?.trim() || null,
      ...(options.picked.length ? { selectedOptions: options.picked, optionsCents: options.optionsCents } : {}),
      buyerNote: cleanBuyerNote(fulfillment.buyerNote),
      handoverId: handover.id,
      zoneId,
      courierId,
      deliveryCompanyId,
      missionId,
      distanceKm,
      courierDistanceKm,
      etaMinutes,
      etaAt,
      status: initialStatus,
      paidAt: new Date(),
      attributedCreatorId: creator?.promoterId ?? null,
      creatorBps: creator?.bps ?? null,
      creatorSource: creator?.source ?? null,
      creatorLiveId: creator?.liveId ?? null,
      promoId: opts?.skipCatalogPromo ? null : product.activePromoId || null,
      promoPercent: opts?.skipCatalogPromo ? 0 : (product.promoPercent ?? 0),
      promoTier: opts?.skipCatalogPromo ? null : product.promoTier,
      // Prix barré : celui de l'article, plus les mêmes suppléments.
      compareAtCents: (() => {
        const base =
          opts?.compareAtCentsOverride !== undefined
            ? opts.compareAtCentsOverride
            : variantPrice
              ? variantPrice.compareAtCents
              : product.compareAtCents;
        return base != null && options.optionsCents ? base + options.optionsCents : base;
      })(),
    },
    include: {
      product: true,
      shop: { select: { id: true, name: true, slug: true } },
      courier: { select: { ...ORDER_COURIER_SELECT, shopId: true, companyId: true } },
      pickupReceipt: true,
    },
  });

  await tx.walletTransaction.update({
    where: { id: purchaseTxn.id },
    data: {
      reference: `PAY:${opts?.checkoutId ?? "x"}:${order.id}`,
      metadata: {
        productId: product.id,
        shopId: product.shopId,
        productCents,
        shippingCents,
        quantity: buyQty,
        currency,
        fulfillmentType: fulfillment.fulfillmentType,
        escrow: true,
        checkoutId: opts?.checkoutId ?? null,
        orderId: order.id,
        optionColor: fulfillment.optionColor ?? null,
        optionSize: fulfillment.optionSize ?? null,
        optionIds: options.picked.map((option) => option.optionId),
        optionsCents: options.optionsCents,
        fx: conversions,
        cdfPerUsd: shopFx.cdfPerUsd,
        kwPerUsd: shopFx.kwPerUsd,
        productCentsOverride: opts?.productCentsOverride != null,
      },
    },
  });

  if (mission) {
    await attachOrderToMission(tx, {
      orderId: order.id,
      mission,
      buyerId,
      courier: order.courier ? { id: order.courier.id, name: order.courier.name } : null,
      feeCents: shippingCents,
      currency,
    });
    order.missionId = mission.id;
    // Achat fait : la prochaine commande reprend le tour de rôle.
    await tx.deliveryQuoteHold.deleteMany({ where: { buyerId, shopId: product.shopId } });
  }
  if (trip) {
    await openShipment(tx, {
      handoverId: handover.id,
      shopId: product.shopId,
      buyerId,
      trip: trip.estimate,
      mode: trip.mode,
    });
  }
  // Les articles suivants du même colis partagent son expédition.
  const shipped = trip
    ? true
    : Boolean(opts?.handoverId && (await tx.shipment.count({ where: { handoverId: opts.handoverId } })));

  await tx.deliveryEvent.create({
    data: {
      orderId: order.id,
      status: initialStatus,
      note:
        fulfillment.fulfillmentType === "PICKUP"
          ? "Payé et bloqué — prêt pour retrait. Le vendeur est payé à la réception."
          : shipped
            ? "Payé et bloqué — le Business prépare et pèse le colis"
          : autoCourierNote
            ? `${autoCourierNote} · argent bloqué jusqu’à réception`
            : "Payé et bloqué — en attente d'un livreur",
      actorUserId: buyerId,
    },
  });

  // QR unique par article : la remise et le paiement ne concernent que ce produit.
  {
    const itemCode = `${handover.code}-${order.id.slice(-4).toUpperCase()}`;
    await tx.pickupReceipt.create({
      data: {
        orderId: order.id,
        code: itemCode,
        qrPayload: buildHandoverQrPayload({
          orderId: order.id,
          code: itemCode,
          shopId: product.shopId,
        }),
      },
    });
  }

  await recordFunnelEvent(tx, {
    kind: "PURCHASE",
    productId: product.id,
    userId: buyerId,
    source: creator ? "creator" : "checkout",
  });

  // Décrément atomique : l'UPDATE verrouille la ligne (variante, puis produit)
  // et la condition est réévaluée après l'attente — deux acheteurs simultanés
  // ne peuvent pas payer la même dernière unité.
  const taken = await takeStock(tx, {
    productId: product.id,
    optionColor: fulfillment.optionColor,
    optionSize: fulfillment.optionSize,
    quantity: buyQty,
  });
  if (taken !== "ok") {
    throw new Error(taken === "variant-required" ? VARIANT_REQUIRED_MESSAGE : "Produit indisponible");
  }
  // Lots : le lot qui expire en premier, noté sur la commande (traçabilité).
  if (product.lotTracking) {
    await takeFromLots(tx, {
      productId: product.id,
      orderId: order.id,
      optionColor: fulfillment.optionColor,
      optionSize: fulfillment.optionSize,
      quantity: buyQty,
      actorUserId: buyerId,
    });
  }
  const stockAfter = await tx.product.findUniqueOrThrow({
    where: { id: product.id },
    select: { quantity: true },
  });
  const nextQty = stockAfter.quantity;
  if (nextQty <= 0) {
    await tx.product.update({
      where: { id: product.id },
      data: { status: "SOLD" },
    });
  }

  if (!opts?.handoverId) {
    if (nextQty <= 0) {
      await tx.cartItem.deleteMany({
        where: { productId: product.id },
      });
    } else {
      await tx.cartItem.deleteMany({
        where: { productId: product.id, userId: buyerId },
      });
    }
  }

  const full = await tx.order.findUnique({
    where: { id: order.id },
    include: {
      product: true,
      shop: { select: { id: true, name: true, slug: true } },
      courier: { select: { ...ORDER_COURIER_SELECT, shopId: true, companyId: true } },
      pickupReceipt: true,
      handover: true,
      deliveryEvents: { orderBy: { createdAt: "asc" } },
    },
  });

  return { order: full!, balanceCents: newBalance };
}

async function refundOrderInternal(
  tx: Tx,
  orderId: string,
  opts: {
    buyerId: string;
    actorUserId: string;
    toStatus: "CANCELLED" | "REFUNDED";
    note: string;
    /** Remettre le produit en stock (défaut: true). */
    restoreStock?: boolean;
  },
) {
  await lockForCancel(tx, orderId);
  const order = await tx.order.findUnique({
    where: { id: orderId },
    include: {
      product: true,
      shop: {
        select: { id: true, name: true, slug: true, organizationId: true },
      },
      pickupReceipt: true,
    },
  });
  if (!order || order.buyerId !== opts.buyerId) {
    throw new Error("Commande introuvable");
  }
  if (order.status === "CANCELLED" || order.status === "REFUNDED") {
    throw new Error("Commande déjà remboursée");
  }
  if (await tx.lossClaim.count({ where: { OR: [{ orderId }, { replacementOrderId: orderId }] } })) {
    throw new Error("Colis perdu ou remplacé : le dossier est suivi par Kwetu Shop");
  }
  // Colis chez le livreur : la boutique ne l'annule plus, il faut d'abord
  // qu'il revienne (« retour » du livreur, ou scan de retour en boutique).
  if (
    opts.actorUserId !== order.buyerId &&
    order.courierPickedUpAt &&
    !order.returnedAt
  ) {
    throw new Error(
      "Le livreur a le colis : annulation possible seulement après son retour",
    );
  }
  // Colis parti : l'acheteur n'annule plus seul (il garderait l'argent et le
  // colis arriverait quand même). Échec de livraison : permis.
  if (
    opts.actorUserId === order.buyerId &&
    (order.status === "OUT_FOR_DELIVERY" ||
      (order.courierPickedUpAt && order.status !== "FAILED"))
  ) {
    throw new Error(
      "Le colis est en route : attendez la remise ou utilisez « Signaler un souci »",
    );
  }
  const cancellable = isOrderCancellable(
    order.status,
    order.pickupReceipt?.redeemedAt,
    order.pickupReceipt?.scannedAt,
  );
  // Réception confirmée = vendeur payé : la commande est close, pour
  // l'acheteur comme pour le vendeur. Un problème après remise passe par
  // « Signaler un souci ». Avant, `escrowReleasedAt` levait ce contrôle :
  // l'acheteur était remboursé en gardant l'article, le stock remontait, et
  // la reprise sur le vendeur (pot Ventes seul, montant recalculé, sans
  // verrou) échouait en « Solde du pot insuffisant ».
  if (order.escrowReleasedAt) {
    throw new Error(
      "Remise confirmée : le vendeur a été payé, la commande est close et ne peut plus être annulée ni remboursée. Un problème après remise passe par « Signaler un souci ».",
    );
  }
  if (!cancellable) {
    if (order.status === "DELIVERED" || order.status === "PICKED_UP") {
      throw new Error("Commande déjà livrée — annulation impossible");
    }
    if (
      order.pickupReceipt?.redeemedAt ||
      order.pickupReceipt?.scannedAt ||
      order.status === "AWAITING_CONFIRM"
    ) {
      throw new Error(
        "QR déjà scanné / réception en confirmation — annulation impossible",
      );
    }
    throw new Error("Commande non annulable / déjà remboursée");
  }
  // Colis entre villes : rend le transport s'il n'est pas parti. Avant de lire
  // le portefeuille du client, crédité par les deux remboursements.
  await onOrderCancelled(tx, order, opts.actorUserId);

  const currency = parseCurrency(order.product.currency);
  const productRefund = refundProductCents(order);
  const shipRefund = shouldRefundShipping(order) ? order.shippingCents : 0;
  const refundCents = productRefund + shipRefund;

  // Précommande : le vendeur vérifié a reçu le prix net dès le paiement.
  // On reprend exactement cette avance (refus si son portefeuille ne la
  // couvre pas). Sans avance, le vendeur n'a encore rien reçu : l'acheteur
  // est remboursé sur l'argent retenu, sans reprise.
  const advance =
    order.purchaseType === "SHIPDEAL" && productRefund > 0
      ? await activeAdvanceForOrder(tx, order.id)
      : null;
  if (advance) {
    await reclaimSellerAdvance(tx, {
      dealId: advance.dealId,
      actorUserId: opts.actorUserId,
      reason: opts.note,
    });
  }

  const wallet = await tx.wallet.findUnique({
    where: { userId: opts.buyerId },
  });
  if (!wallet) throw new Error("Portefeuille introuvable");

  const newBalance = walletCents(wallet, currency) + refundCents;

  await tx.wallet.update({
    where: { id: wallet.id },
    data: applyBucketDelta(wallet, currency, refundCents, "BUYER"),
  });

  await tx.walletTransaction.create({
    data: {
      walletId: wallet.id,
      type: "REFUND",
      amountCents: refundCents,
      currency,
      balanceAfterCents: newBalance,
      provider: "INTERNAL",
      status: "SUCCESS",
      reference: `REF-${order.id.slice(0, 8)}`,
      metadata: {
        orderId: order.id,
        productId: order.productId,
        toStatus: opts.toStatus,
        productRefund,
        shippingRefund: shipRefund,
        fee: 0,
      },
    },
  });

  const updated = await tx.order.update({
    where: { id: order.id },
    data: { status: opts.toStatus },
    include: {
      product: true,
      shop: { select: { id: true, name: true, slug: true } },
      pickupReceipt: true,
      courier: { select: { ...ORDER_COURIER_SELECT, shopId: true, companyId: true } },
    },
  });

  await tx.deliveryEvent.create({
    data: {
      orderId: order.id,
      status: opts.toStatus,
      note: opts.note,
      actorUserId: opts.actorUserId,
    },
  });
  // Remboursée, quel que soit le chemin : plus de demande d'annulation ouverte.
  await tx.orderCancelRequest.updateMany({
    where: { orderId: order.id, status: { in: ["PENDING", "APPROVED"] } },
    data: { status: "DONE", closedAt: new Date() },
  });

  if (order.purchaseType === "SHIPDEAL") {
    // Remise d'une précommande : les unités sont dans le stock réservé, pas
    // dans Product.quantity. On clôt la précommande et on libère les unités.
    await onShipDealOrderRefunded(tx, {
      orderId: order.id,
      actorUserId: opts.actorUserId,
      refundCents,
      note: opts.note,
    });
  } else if (opts.restoreStock !== false) {
    // Toutes les unités de la commande, sur sa variante s'il y en a une.
    // Variante supprimée depuis : rien n'est remis, le statut ne bouge pas.
    const restocked = await restock(tx, {
      productId: order.productId,
      optionColor: order.optionColor,
      optionSize: order.optionSize,
      quantity: Math.max(1, order.quantity),
    });
    if (restocked) {
      await tx.product.update({
        where: { id: order.productId },
        data: { status: "ACTIVE" },
      });
      // Unités prises dans des lots : retour au lot, ou hors vente s'il a périmé depuis.
      await returnOrderLots(tx, { id: order.id, productId: order.productId, shopId: order.shopId }, opts.actorUserId ?? null);
    }
  } else {
    // Stock épuisé / défectueux : ne pas remettre en vente
    await tx.product.update({
      where: { id: order.productId },
      data: { status: "HIDDEN" },
    });
  }

  await maybeCompleteShopHandover(tx, order.handoverId);

  return {
    order: updated,
    balanceCents: newBalance,
    refundCents,
    shop: order.shop,
  };
}

/** Annulation décidée par l'équipe Kwetu Shop (demande d'annulation). */
export async function cancelOrderByPlatform(
  tx: Tx,
  actorUserId: string,
  orderId: string,
  opts: { note: string; restoreStock: boolean },
) {
  const order = await tx.order.findUnique({ where: { id: orderId }, select: { buyerId: true } });
  if (!order) throw new Error("Commande introuvable");
  return refundOrderInternal(tx, orderId, {
    buyerId: order.buyerId,
    actorUserId,
    toStatus: "CANCELLED",
    note: opts.note,
    restoreStock: opts.restoreStock,
  });
}

/** Annulation client : remboursement + restore stock. */
export async function cancelOrder(tx: Tx, buyerId: string, orderId: string) {
  return refundOrderInternal(tx, orderId, {
    buyerId,
    actorUserId: buyerId,
    toStatus: "CANCELLED",
    note: "Commande annulée par le client — remboursement effectué",
    restoreStock: true,
  });
}

/** Remboursement client (colis non livré). */
export async function refundUndeliveredOrder(
  tx: Tx,
  buyerId: string,
  orderId: string,
) {
  return refundOrderInternal(tx, orderId, {
    buyerId,
    actorUserId: buyerId,
    toStatus: "REFUNDED",
    note: "Remboursement — colis non livré",
    restoreStock: true,
  });
}

/**
 * Annulation vendeur : remboursement client + message d'excuse avec motif.
 */
export async function cancelOrderByVendor(
  tx: Tx,
  vendorUserId: string,
  orderId: string,
  reason: CancelReasonCode,
  extraNote?: string,
) {
  const order = await tx.order.findUnique({
    where: { id: orderId },
    include: {
      shop: { select: { organizationId: true, name: true } },
      product: { select: { title: true } },
      pickupReceipt: true,
    },
  });
  if (!order) throw new Error("Commande introuvable");

  const member = await tx.member.findFirst({
    where: {
      userId: vendorUserId,
      organizationId: order.shop.organizationId,
    },
  });
  // Équipe du Business : seulement un rôle qui peut annuler (administrateur, gérant).
  const teamRole = member
    ? null
    : await tx.shopMember.findFirst({
        where: { shopId: order.shopId, userId: vendorUserId, status: "ACTIVE" },
        select: { role: true },
      });
  if (!member && !(teamRole && roleCan(teamRole.role, "orders.cancel"))) {
    throw new Error("Réservé au vendeur du Business");
  }

  const meta = CANCEL_REASONS[reason];
  const result = await refundOrderInternal(tx, orderId, {
    buyerId: order.buyerId,
    actorUserId: vendorUserId,
    toStatus: "CANCELLED",
    note: `Annulation vendeur — ${meta.label}${extraNote ? `: ${extraNote}` : ""}`,
    restoreStock: meta.restoreStock,
  });

  let conversation = await tx.conversation.findUnique({
    where: {
      buyerId_shopId: {
        buyerId: order.buyerId,
        shopId: order.shopId,
      },
    },
  });
  if (!conversation) {
    conversation = await tx.conversation.create({
      data: {
        buyerId: order.buyerId,
        shopId: order.shopId,
        productId: order.productId,
      },
    });
  } else {
    await tx.conversation.update({
      where: { id: conversation.id },
      data: { productId: order.productId, buyerDeletedAt: null, sellerDeletedAt: null },
    });
  }

  const body = buildVendorCancelMessage({
    shopName: result.shop.name,
    productTitle: order.product.title,
    reason,
    extraNote,
    refundCents: result.refundCents,
  });

  await tx.message.create({
    data: {
      conversationId: conversation.id,
      senderId: vendorUserId,
      body,
      kind: "ORDER_CANCELLED",
    },
  });
  await tx.conversation.update({
    where: { id: conversation.id },
    data: { updatedAt: new Date() },
  });

  return {
    ...result,
    conversationId: conversation.id,
    reason,
    reasonLabel: meta.label,
  };
}

/**
 * Verse le transport, moins la part Kwetu Shop : au livreur, ou à sa société
 * s'il travaille pour un partenaire. Idempotent par commande.
 */
export async function releaseShippingToCourier(tx: Tx, orderId: string) {
  const order = await tx.order.findUnique({
    where: { id: orderId },
    include: {
      product: { select: { currency: true } },
      shop: { select: { ownerUserId: true, fxCdfPerUsd: true, fxKwPerUsd: true } },
      courier: { select: { id: true, userId: true, companyId: true, shopId: true } },
    },
  });
  if (!order || order.shippingCents <= 0) return null;
  // Colis perdu : son transport suit la commande de remplacement, ou revient
  // à l'acheteur (lib/delivery/loss).
  if (await tx.lossClaim.count({ where: { orderId } })) return null;
  // Transport rendu à l'acheteur par le support (la course n'a pas eu lieu) :
  // plus rien à verser. Le verrou évite qu'un livreur soit payé pendant que
  // ce remboursement est décidé.
  await tx.order.updateMany({
    where: { id: order.id },
    data: { updatedAt: new Date() },
  });
  const supportRefund = await tx.orderRefund.findUnique({
    where: { orderId: order.id },
    select: { shippingRefundCents: true },
  });
  if (supportRefund && supportRefund.shippingRefundCents > 0) return null;
  const existing = await tx.platformFee.findUnique({
    where: { orderId_kind: { orderId: order.id, kind: "SHIPPING" } },
  });
  if (existing && !existing.reversedAt) return null;

  const currency = parseCurrency(order.product.currency);
  const fx = shopFxRates(order.shop);
  const feeSettings = (await loadFeeRates())(orderRateDate(order));
  const fee = shippingFeeCents(
    order.shippingCents,
    currency,
    fx,
    feeSettings.shippingFeeBps,
  );
  const net = courierNetCents(
    order.shippingCents,
    currency,
    fx,
    feeSettings.shippingFeeBps,
  );

  // Livreur de la boutique : elle livre elle-même, le transport lui revient.
  const shopDelivers = Boolean(order.courier && !order.courier.companyId && order.courier.shopId === order.shopId);
  const payeeUserId = order.courier?.companyId
    ? null
    : (shopDelivers && order.shop.ownerUserId) || order.courier?.userId || null;

  if (order.courier?.companyId) {
    await creditCompanyDelivery(tx, {
      companyId: order.courier.companyId,
      orderId: order.id,
      courierId: order.courier.id,
      cents: net,
      currency,
    });
  } else if (payeeUserId) {
    const wallet = await tx.wallet.upsert({
      where: { userId: payeeUserId },
      create: { userId: payeeUserId, balanceCents: 0, currency: "USD" },
      update: {},
    });
    await lockWallet(tx, wallet.id);
    const locked = await tx.wallet.findUnique({ where: { id: wallet.id } });
    if (!locked) throw new Error("Portefeuille livreur introuvable");

    if (net > 0) {
      const newBalance = walletCents(locked, currency) + net;
      await tx.wallet.update({
        where: { id: locked.id },
        data: applyBucketDelta(locked, currency, net, "COURIER"),
      });
      await tx.walletTransaction.create({
        data: {
          walletId: locked.id,
          type: "COURIER_PAYOUT",
          amountCents: net,
          currency,
          balanceAfterCents: newBalance,
          provider: "INTERNAL",
          status: "SUCCESS",
          reference: `CRR-${order.id.slice(0, 8)}`,
          metadata: {
            orderId: order.id,
            gross: order.shippingCents,
            fee,
            net,
            ...(shopDelivers ? { shopDelivery: true } : {}),
          },
        },
      });
    }
  } else {
    await tx.order.update({
      where: { id: order.id },
      data: { shippingFeePending: true, shippingFeeCents: fee },
    });
    return { pending: true, fee };
  }

  if (fee > 0 || net > 0) {
    await creditTreasury(tx, {
      amountCents: fee,
      currency,
      kind: "SHIPPING",
      orderId: order.id,
      shopId: order.shopId,
      courierId: order.courierId,
      fx,
      grossFeeCents: fee,
      providerCostCents: 0,
      partnerShareCents: net,
      feeBpsSnapshot: feeSettings.shippingFeeBps,
      providerBpsSnapshot: 0,
    });
  }

  await tx.order.update({
    where: { id: order.id },
    data: {
      shippingFeeCents: fee,
      shippingFeePending: false,
    },
  });
  return { net, fee };
}

/** Crédite le vendeur (prix − commission %) une fois la réception confirmée. */
export async function releaseEscrowToSeller(tx: Tx, orderId: string) {
  const order = await tx.order.findUnique({
    where: { id: orderId },
    include: {
      shop: {
        select: {
          ownerUserId: true,
          fxCdfPerUsd: true,
          fxKwPerUsd: true,
        },
      },
      product: { select: { currency: true, creatorCommissionBps: true } },
    },
  });
  if (!order || order.escrowReleasedAt) return null;
  const sellerId = order.shop.ownerUserId;
  if (!sellerId) return null;
  // Argent déjà rendu à l'acheteur : le vendeur ne peut plus être payé, même
  // si la commande a été remise en route depuis son annulation.
  const refunded = await tx.walletTransaction.findFirst({
    where: {
      type: "REFUND",
      status: "SUCCESS",
      reference: `REF-${order.id.slice(0, 8)}`,
      metadata: { path: ["orderId"], equals: order.id },
    },
    select: { id: true },
  });
  if (refunded) {
    throw new Error(
      "Commande déjà remboursée : la réception ne peut plus être confirmée.",
    );
  }
  // Précommande d'une boutique vérifiée : le prix net a déjà été versé au
  // paiement (avance). La remise n'enregistre que la commission figée.
  const { advance, currency, fx, feeBps, rewardState, consumeGrant, fee, creatorFee, creditCents } =
    await quoteSellerFees(tx, order);

  if (order.productCents <= 0) {
    await tx.order.update({
      where: { id: order.id },
      data: {
        escrowReleasedAt: new Date(),
        saleFeeCents: 0,
        saleFeeBps: feeBps,
        creatorFeeCents: 0,
      },
    });
    await releaseShippingToCourier(tx, order.id);
    if (order.purchaseType === "SHIPDEAL") {
      await onShipDealOrderSettled(tx, order.id);
    }
    return { credited: 0 };
  }

  const wallet = await tx.wallet.upsert({
    where: { userId: sellerId },
    create: { userId: sellerId, balanceCents: 0, currency: "USD" },
    update: {},
  });
  await lockWallet(tx, wallet.id);
  const locked = await tx.wallet.findUnique({ where: { id: wallet.id } });
  if (!locked) throw new Error("Portefeuille vendeur introuvable");

  let newBalance = walletCents(locked, currency);
  if (!advance) {
    newBalance += creditCents;
    await tx.wallet.update({
      where: { id: locked.id },
      data: applyBucketDelta(locked, currency, creditCents, "VENDOR"),
    });
    await tx.walletTransaction.create({
      data: {
        walletId: locked.id,
        type: "ESCROW_RELEASE",
        amountCents: creditCents,
        currency,
        balanceAfterCents: newBalance,
        provider: "INTERNAL",
        status: "SUCCESS",
        reference: `ESC-${order.id.slice(0, 8)}`,
        metadata: {
          orderId: order.id,
          productId: order.productId,
          shopId: order.shopId,
          buyerId: order.buyerId,
          gross: order.productCents,
          fee,
          net: creditCents,
        },
      },
    });
  }

  if (fee > 0 || creditCents > 0) {
    await creditTreasury(tx, {
      amountCents: fee,
      currency,
      kind: "SALE",
      orderId: order.id,
      shopId: order.shopId,
      fx,
      grossFeeCents: fee,
      providerCostCents: 0,
      partnerShareCents: creditCents,
      feeBpsSnapshot: feeBps,
      providerBpsSnapshot: 0,
    });
  }

  if (creatorFee > 0 && order.attributedCreatorId) {
    const creatorWallet = await tx.wallet.upsert({
      where: { userId: order.attributedCreatorId },
      create: {
        userId: order.attributedCreatorId,
        balanceCents: 0,
        currency: "USD",
      },
      update: {},
    });
    await lockWallet(tx, creatorWallet.id);
    const creatorLocked = await tx.wallet.findUnique({
      where: { id: creatorWallet.id },
    });
    if (creatorLocked) {
      const creatorBalance = walletCents(creatorLocked, currency) + creatorFee;
      await tx.wallet.update({
        where: { id: creatorLocked.id },
        data: applyBucketDelta(creatorLocked, currency, creatorFee, "BUYER"),
      });
      await tx.walletTransaction.create({
        data: {
          walletId: creatorLocked.id,
          type: "ESCROW_RELEASE",
          amountCents: creatorFee,
          currency,
          balanceAfterCents: creatorBalance,
          provider: "INTERNAL",
          status: "SUCCESS",
          reference: `CRE-${order.id.slice(0, 8)}`,
          metadata: {
            orderId: order.id,
            productId: order.productId,
            shopId: order.shopId,
            role: "creator",
          },
        },
      });
    }
  }

  await tx.order.update({
    where: { id: order.id },
    data: {
      escrowReleasedAt: new Date(),
      saleFeeCents: fee,
      saleFeeBps: feeBps,
      creatorFeeCents: creatorFee,
    },
  });
  if (consumeGrant && rewardState && rewardState.commissionGrantRemaining > 0) {
    await tx.shopRewardState.update({
      where: { shopId: order.shopId },
      data: {
        commissionGrantRemaining: rewardState.commissionGrantRemaining - 1,
      },
    });
  }
  if (sellerId) {
    await grantShipCashOnEscrow(
      tx,
      {
        id: order.id,
        shopId: order.shopId,
        buyerId: order.buyerId,
        productCents: order.productCents,
        compareAtCents: order.compareAtCents,
        promoPercent: order.promoPercent,
        promoId: order.promoId,
        promoTier: order.promoTier,
      },
      { userId: sellerId, currency },
    );
  }
  await releaseShippingToCourier(tx, order.id);
  await maybeCompleteShopHandover(tx, order.handoverId);
  if (order.purchaseType === "SHIPDEAL") {
    await onShipDealOrderSettled(tx, order.id);
  }
  return {
    // avance précommande : déjà créditée au paiement, rien de nouveau ici
    credited: advance ? 0 : creditCents,
    sellerBalance: newBalance,
    currency,
    fee,
  };
}
