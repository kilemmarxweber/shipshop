import { withWalletPin } from "@/lib/security/wallet-pin/guard";
import { OptionInputError } from "@/lib/options/options";
import { refusePendingPasswordChange } from "@/lib/security/money-access";
import { isInsufficientFunds, purchaseProduct } from "@/lib/checkout";
import { recordCheckout } from "@/lib/checkout-record";
import { planCart } from "@/lib/delivery/cart-plan";
import { missionOption, type PlannedMission } from "@/lib/delivery/mission-plan";
import { announceLivePurchases } from "@/lib/growth/live-purchase";
import { notifyOrderEvent } from "@/lib/messaging/notify";
import { notifyBuyerOrdersPaid, scheduleNotice } from "@/lib/notify/order-notices";
import { walletEquivalentCents } from "@/lib/money";
import {
    cartCheckoutFingerprint,
    checkoutPaymentId,
    lockBuyerCheckout,
} from "@/lib/payments/checkout-guard";
import {
    beginIdempotentInTx,
    completeIdempotentInTx,
    IdempotencyKeyReusedError,
} from "@/lib/payments/idempotent-op";
import { idempotencyFrom } from "@/lib/payments/ledger";
import { prisma } from "@/lib/prisma";
import { getOrCreateWallet, getSession } from "@/lib/session";
import { createCollectRun, notifyCollectRun, type CollectPlan } from "@/lib/shipments/collect-run";
import { createShopHandover } from "@/lib/shop-handover";
import { TRANSPORT_MODES } from "@/lib/transport/rules";
import { NextResponse } from "next/server";
import { z } from "zod";
import { refuseWorkAccountPurchase } from "@/lib/work-account";

const coord = z
  .union([z.number(), z.null()])
  .optional()
  .transform((value) =>
    typeof value === "number" && Number.isFinite(value) ? value : null,
  );

const schema = z.object({
  fulfillmentType: z.enum(["DELIVERY", "PICKUP"]),
  deliveryCityId: z.string().max(80).optional().nullable(),
  deliveryCity: z.string().max(80).optional().nullable(),
  deliveryAddress: z.string().max(400).optional().nullable(),
  deliveryCommune: z.string().max(120).optional().nullable(),
  deliveryQuartier: z.string().max(120).optional().nullable(),
  deliveryAvenue: z.string().max(120).optional().nullable(),
  deliveryParcelle: z.string().max(40).optional().nullable(),
  deliveryLat: coord,
  deliveryLng: coord,
  contactPhone: z
    .string()
    .trim()
    .min(8)
    .max(24)
    .regex(/^\+?[0-9]{8,20}$/, "Téléphone de contact invalide"),
  attributedCreatorId: z.string().min(1).optional().nullable(),
  /** Boutique dans une autre ville : moyen de transport choisi. */
  transportMode: z.enum(TRANSPORT_MODES).optional().nullable(),
  /** Aucune route ouverte : l'acheteur a demandé le transport sur devis. */
  transportOnQuote: z.boolean().optional(),
  /**
   * Le client a vu la collecte entre boutiques et son prix (/api/cart/plan).
   * Sans ce drapeau (anciennes versions), chaque boutique expédie de son côté.
   */
  groupTransport: z.boolean().optional(),
  /** Frais de livraison affichés au client : jamais débité davantage. */
  expectedShippingCents: z.number().int().min(0).optional().nullable(),
  idempotencyKey: z.string().min(8).max(128).optional(),
  /** Payer une partie du panier seulement ; absent : tout le panier. */
  cartItemIds: z.array(z.string().min(1).max(64)).min(1).max(100).optional(),
});

const SHIPPING_CHANGED = "Le prix de la livraison a changé : vérifiez le panier avant de payer";

type CheckoutPayload = {
  orders: {
    id: string;
    fulfillmentType: string;
    courierId?: string | null;
  }[];
  tickets: unknown[];
  balanceCents: number;
  count: number;
  checkoutId?: string;
  replayed?: boolean;
  /** Collectes entre boutiques créées par ce paiement. */
  collectIds?: string[];
};

function issuePath(issue: { path?: unknown }) {
  const path = issue.path;
  if (Array.isArray(path)) return path.map(String);
  if (typeof path === "string") return [path];
  return [];
}

function publicCheckoutError(error: unknown) {
  const issues =
    error &&
    typeof error === "object" &&
    "issues" in error &&
    Array.isArray((error as { issues: { path?: unknown }[] }).issues)
      ? (error as { issues: { path?: unknown }[] }).issues
      : null;
  if (issues?.length) {
    const phone = issues.some((issue) =>
      issuePath(issue).includes("contactPhone"),
    );
    return phone
      ? "Téléphone de contact invalide"
      : "Données de paiement invalides";
  }
  const prismaCode =
    error && typeof error === "object" && "code" in error
      ? String((error as { code: unknown }).code)
      : "";
  if (prismaCode === "P2003") {
    return "Commande incomplète — réessaie";
  }
  if (prismaCode === "P2002" || prismaCode === "P2021") {
    return "Le paiement n’a pas pu s’enregistrer — réessaie";
  }
  if (prismaCode === "P2028" || prismaCode === "P2034") {
    return "Le paiement a pris trop de temps — réessaie";
  }
  const message = error instanceof Error ? error.message.trim() : "";
  if (/solde du pot insuffisant|solde insuffisant/i.test(message)) {
    return "Solde insuffisant — rechargez votre portefeuille";
  }
  if (/transaction is aborted|25P02|can't execute/i.test(message)) {
    return "Écriture base interrompue — réessaie le paiement";
  }
  if (
    message &&
    message.length < 180 &&
    !/turbopack|__next|internal server error|Invalid `|ECONN|circular|prepared statement|08P01|bind message|at \w+ \(/i.test(
      message,
    )
  ) {
    return message;
  }
  console.error("[checkout]", prismaCode || message || error);
  return "Paiement impossible — réessaie dans un instant";
}

function asPayload(value: unknown): CheckoutPayload | null {
  if (!value || typeof value !== "object") return null;
  const row = value as CheckoutPayload;
  if (!Array.isArray(row.orders)) return null;
  return row;
}

/** Achats : solde Kuetu Shop uniquement. CinetPay = dépôt / retrait. */
async function handlePOST(req: Request) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }
  const pending = await refusePendingPasswordChange(session.user.id);
  if (pending) return pending;
  const refused = await refuseWorkAccountPurchase(session.user.id);
  if (refused) return refused;

  try {
    const parsed = schema.safeParse(await req.json());
    if (!parsed.success) {
      return NextResponse.json(
        { error: publicCheckoutError(parsed.error) },
        { status: 400 },
      );
    }
    const fulfillment = parsed.data;
    const key = idempotencyFrom(req, fulfillment.idempotencyKey);

    await getOrCreateWallet(session.user.id);

    // Les lignes payées ; les autres restent au panier.
    const only = fulfillment.cartItemIds ? [...new Set(fulfillment.cartItemIds)] : null;
    const lines = { userId: session.user.id, ...(only ? { id: { in: only } } : {}) };

    // Calculé avant la transaction : le serveur d'itinéraires ne doit pas être
    // appelé pendant qu'un portefeuille est verrouillé.
    let missions: PlannedMission[] = [];
    let collects: CollectPlan[] = [];
    if (fulfillment.fulfillmentType === "DELIVERY") {
      const preview = await prisma.cartItem.findMany({
        where: lines,
        select: { quantity: true, product: { select: { shopId: true, weightGrams: true } } },
      });
      ({ missions, collects } = await planCart({
        items: preview,
        to: {
          buyerId: session.user.id,
          cityId: fulfillment.deliveryCityId,
          city: fulfillment.deliveryCity,
          commune: fulfillment.deliveryCommune,
          lat: fulfillment.deliveryLat,
          lng: fulfillment.deliveryLng,
        },
        transportMode: fulfillment.transportMode,
        transportOnQuote: fulfillment.transportOnQuote,
        strict: true,
        groupTransport: fulfillment.groupTransport === true,
      }));
    }

    const result = await prisma.$transaction(
      async (tx) => {
        // Deux envois simultanés passent l'un après l'autre.
        await lockBuyerCheckout(tx, session.user.id);

        const cartItems = await tx.cartItem.findMany({
          where: lines,
          include: {
            product: {
              select: {
                id: true,
                priceCents: true,
                currency: true,
                status: true,
                shopId: true,
                quantity: true,
                variants: { select: { variantKey: true, quantity: true } },
                shop: {
                  select: {
                    id: true,
                    name: true,
                    fxCdfPerUsd: true,
                    fxKwPerUsd: true,
                  },
                },
              },
            },
          },
          orderBy: { createdAt: "asc" },
        });

        const cartHash = cartItems.length
          ? cartCheckoutFingerprint(
              session.user.id,
              cartItems.map((item) => ({
                productId: item.productId,
                quantity: item.quantity,
                // Options : un autre panier. Sans options, même empreinte qu'avant.
                variantKey: item.optionsKey ? `${item.variantKey}|${item.optionsKey}` : item.variantKey,
              })),
            )
          : "";

        // Même clé : le même paiement envoyé deux fois, on rend sa réponse.
        // Autre clé : un nouvel achat, même si le panier est identique.
        const began = await beginIdempotentInTx(tx, {
          userId: session.user.id,
          scope: "CHECKOUT",
          key,
          requestHash: cartHash,
          // Panier vidé par ce paiement : il ne manquait que la réponse.
          allowHashMismatch: cartItems.length === 0,
        });
        if (began.replayed) {
          await tx.cartItem.deleteMany({ where: lines });
          return {
            ...(asPayload(began.replay.response) ?? {
              orders: [],
              tickets: [],
              balanceCents: 0,
              count: 0,
            }),
            replayed: true,
          };
        }

        if (cartItems.length === 0) {
          throw new Error("Panier vide");
        }
        if (only && cartItems.length !== only.length) {
          throw new Error("Le panier a changé : vérifiez-le avant de payer");
        }

        // Stock par produit, toutes variantes confondues ; puis par variante.
        const wanted = new Map<string, number>();
        for (const item of cartItems) {
          wanted.set(item.productId, (wanted.get(item.productId) ?? 0) + Math.max(1, item.quantity));
        }
        // Une variante peut être sur plusieurs lignes (options différentes) : on additionne.
        const perVariant = new Map<string, number>();
        for (const item of cartItems) {
          const slot = `${item.productId}|${item.variantKey}`;
          perVariant.set(slot, (perVariant.get(slot) ?? 0) + Math.max(1, item.quantity));
        }
        const variantShort = (item: (typeof cartItems)[number]) => {
          if (!item.product.variants.length) return false;
          const row = item.product.variants.find((entry) => entry.variantKey === item.variantKey);
          return !row || row.quantity < (perVariant.get(`${item.productId}|${item.variantKey}`) ?? 1);
        };
        const unavailable = cartItems.filter(
          (item) =>
            item.product.status !== "ACTIVE" ||
            item.product.quantity <= 0 ||
            item.product.quantity < (wanted.get(item.productId) ?? 1) ||
            variantShort(item),
        );
        if (unavailable.length > 0) {
          throw new Error("Certains produits ne sont plus disponibles");
        }

        const wallet = await tx.wallet.findUnique({
          where: { userId: session.user.id },
        });
        if (!wallet) throw new Error("Portefeuille introuvable");
        const priced = cartItems.filter((item) => item.product.priceCents > 0);
        const haveUsd = walletEquivalentCents(wallet, "USD");
        if (priced.length > 0 && haveUsd <= 0) {
          const err = new Error("Solde insuffisant") as Error & {
            code: "INSUFFICIENT_FUNDS";
            needed: number;
            balance: number;
          };
          err.code = "INSUFFICIENT_FUNDS";
          err.needed =
            priced[0].product.priceCents * Math.max(1, priced[0].quantity);
          err.balance = 0;
          throw err;
        }

        const byShop = new Map<string, typeof cartItems>();
        for (const item of cartItems) {
          const list = byShop.get(item.product.shopId) ?? [];
          list.push(item);
          byShop.set(item.product.shopId, list);
        }

        const checkoutId = checkoutPaymentId(session.user.id, key);
        const orders: CheckoutPayload["orders"] = [];
        const tickets = [];
        // Panier modifié depuis le découpage : les parts de chaque mission seraient fausses.
        if (missions.some((mission) => mission.stops.some((stop) => !byShop.has(stop.shopId)))) {
          throw new Error(SHIPPING_CHANGED);
        }
        let shippingTotal = 0;
        let balanceCents = wallet.balanceCents;
        let unit = 0;
        for (const [shopId, items] of byShop) {
          const handover = await createShopHandover(
            tx,
            session.user.id,
            shopId,
          );
          let first = true;
          const ticketOrderIds: string[] = [];
          for (const item of items) {
            const units = Math.max(1, item.quantity);
            for (let i = 0; i < units; i++) {
              unit += 1;
              const purchased = await purchaseProduct(
                tx,
                session.user.id,
                item.productId,
                {
                  ...fulfillment,
                  optionColor: item.optionColor,
                  optionSize: item.optionSize,
                  // Toujours ceux de la ligne, jamais ceux du corps de la requête.
                  optionIds: item.optionIds,
                  buyerNote: item.buyerNote,
                },
                {
                  handoverId: handover.id,
                  skipShippingQuote: !first,
                  shippingCents: 0,
                  attributedCreatorId: fulfillment.attributedCreatorId,
                  checkoutId,
                  mission: first ? missionOption(missions, shopId) : undefined,
                  paymentRef: `PAY:${checkoutId}:${item.productId}:${unit}`,
                },
              );
              orders.push({
                id: purchased.order.id,
                fulfillmentType: purchased.order.fulfillmentType,
                courierId: purchased.order.courierId ?? null,
              });
              ticketOrderIds.push(purchased.order.id);
              shippingTotal += purchased.order.shippingCents;
              balanceCents = purchased.balanceCents;
              first = false;
            }
          }
          tickets.push({
            id: handover.id,
            shopId,
            shopName: items[0]?.product.shop.name ?? "",
            code: handover.code,
            qrPayload: handover.qrPayload,
            orderIds: ticketOrderIds,
            itemCount: items.length,
          });
        }
        const collectIds: string[] = [];
        for (const plan of collects) {
          const lead = byShop.get(plan.lead.shopId)?.[0]?.product;
          if (!lead) continue;
          const fee = await createCollectRun(tx, plan, {
            buyerId: session.user.id,
            currency: lead.currency,
            shop: lead.shop,
            orderIds: orders.map((order) => order.id),
          });
          if (!fee) continue;
          shippingTotal += fee;
          collectIds.push(plan.id);
        }
        if (collectIds.length) {
          balanceCents = (await tx.wallet.findUniqueOrThrow({ where: { userId: session.user.id } })).balanceCents;
        }
        // Disponibilités changées depuis l'affichage : rien n'est débité.
        if (fulfillment.expectedShippingCents != null && shippingTotal > fulfillment.expectedShippingCents) {
          throw new Error(SHIPPING_CHANGED);
        }
        await recordCheckout(tx, {
          checkoutId,
          buyerId: session.user.id,
          orderIds: orders.map((order) => order.id),
          fulfillmentType: fulfillment.fulfillmentType,
          deliveryCityId: fulfillment.deliveryCityId,
          deliveryCity: fulfillment.deliveryCity,
          deliveryAddress: fulfillment.deliveryAddress,
          contactPhone: fulfillment.contactPhone,
        });
        await tx.cartItem.deleteMany({ where: lines });
        const fresh: CheckoutPayload = {
          orders,
          tickets,
          balanceCents,
          count: orders.length,
          checkoutId,
          replayed: false,
          collectIds,
        };
        await completeIdempotentInTx(tx, {
          userId: session.user.id,
          scope: "CHECKOUT",
          key,
          httpStatus: 201,
          response: fresh,
        });
        return fresh;
      },
      { maxWait: 15_000, timeout: 60_000 },
    );

    const payload = asPayload(result);
    if (!payload) {
      return NextResponse.json({ error: "Panier vide" }, { status: 400 });
    }

    // Réponse rejouée : tout le monde a déjà été prévenu.
    if (payload.replayed) return NextResponse.json(payload, { status: 201 });

    for (const id of payload.collectIds ?? []) scheduleNotice("collect run", () => notifyCollectRun(id));
    const paidIds = payload.orders.map((order) => order.id);
    // Client en train de suivre le live de la boutique : achat annoncé au live.
    void announceLivePurchases(session.user.id, paidIds);
    scheduleNotice("orders paid", () => notifyBuyerOrdersPaid(paidIds));
    for (const order of payload.orders) {
      void import("@/lib/delivery/service")
        .then(({ notifyShopNewOrder }) => notifyShopNewOrder(order.id))
        .catch(console.error);
      const eventKey =
        order.fulfillmentType === "PICKUP"
          ? "PICKUP_READY"
          : order.courierId
            ? "COURIER_ASSIGNED"
            : null;
      if (eventKey)
        void notifyOrderEvent(order.id, eventKey).catch(console.error);
    }

    return NextResponse.json(payload, { status: 201 });
  } catch (error) {
    if (error instanceof IdempotencyKeyReusedError) {
      return NextResponse.json(
        {
          error:
            "Ton paiement précédent est déjà enregistré : vérifie tes commandes avant de payer ce panier",
          code: "ALREADY_PAID",
        },
        { status: 409 },
      );
    }
    if (isInsufficientFunds(error)) {
      return NextResponse.json(
        {
          error: "Solde insuffisant — rechargez votre portefeuille",
          code: "INSUFFICIENT_FUNDS",
          needed: error.needed ?? 0,
          balance: error.balance ?? 0,
        },
        { status: 402 },
      );
    }
    if (error instanceof Error && error.message === SHIPPING_CHANGED) {
      return NextResponse.json({ error: SHIPPING_CHANGED, code: "SHIPPING_CHANGED" }, { status: 400 });
    }
    // Option épuisée ou retirée depuis l'ajout au panier : le dire précisément.
    if (error instanceof OptionInputError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    }
    const message = publicCheckoutError(error);
    return NextResponse.json({ error: message }, { status: 400 });
  }
}

export const POST = withWalletPin(["cart.checkout"], handlePOST);
