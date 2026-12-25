import { NextResponse } from "next/server";
import { z } from "zod";
import { planCart } from "@/lib/delivery/cart-plan";
import { deliveryCents, parseCurrency } from "@/lib/money";
import { prisma, withDbRetry } from "@/lib/prisma";
import { getSession } from "@/lib/session";
import { TRANSPORT_MODES } from "@/lib/transport/rules";

const schema = z.object({
  deliveryCityId: z.string().max(80).optional().nullable(),
  deliveryCity: z.string().max(80).optional().nullable(),
  deliveryCommune: z.string().max(120).optional().nullable(),
  deliveryLat: z.number().optional().nullable(),
  deliveryLng: z.number().optional().nullable(),
  transportMode: z.enum(TRANSPORT_MODES).optional().nullable(),
  transportOnQuote: z.boolean().optional(),
  /** Payer une partie du panier seulement ; absent : tout le panier. */
  cartItemIds: z.array(z.string().min(1).max(64)).min(1).max(100).optional(),
});

/**
 * Avant paiement : combien de courses, avec quelles boutiques, à quel prix.
 * Calculé sur le panier enregistré, comme le paiement.
 */
export async function POST(req: Request) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  const body = schema.safeParse(await req.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: "Adresse de livraison invalide" }, { status: 400 });

  try {
    const items = await withDbRetry(() =>
      prisma.cartItem.findMany({
        where: {
          userId: session.user.id,
          ...(body.data.cartItemIds ? { id: { in: body.data.cartItemIds } } : {}),
        },
        orderBy: { createdAt: "asc" },
        select: {
          quantity: true,
          product: {
            select: {
              shopId: true,
              weightGrams: true,
              currency: true,
              shop: { select: { name: true, fxCdfPerUsd: true, fxKwPerUsd: true } },
            },
          },
        },
      }),
    );
    const { missions, collects, unavailable } = await planCart({
      items,
      to: {
        buyerId: session.user.id,
        holdPrice: true,
        cityId: body.data.deliveryCityId,
        city: body.data.deliveryCity,
        commune: body.data.deliveryCommune,
        lat: body.data.deliveryLat,
        lng: body.data.deliveryLng,
      },
      transportMode: body.data.transportMode,
      transportOnQuote: body.data.transportOnQuote,
      strict: false,
      groupTransport: true,
    });
    // Comme au paiement : la monnaie du premier article de la boutique.
    const first = new Map<string, (typeof items)[number]["product"]>();
    for (const { product } of items) if (!first.has(product.shopId)) first.set(product.shopId, product);
    const inShopMoney = (shopId: string, usdCents: number) => {
      const product = first.get(shopId)!;
      return { cents: deliveryCents(usdCents, product.currency, product.shop), currency: parseCurrency(product.currency) };
    };

    let shippingCents = 0;
    const missionViews = missions.map((mission) => {
      const shops = mission.stops.map((stop) => {
        const fee = inShopMoney(stop.shopId, stop.shippingUsdCents);
        shippingCents += fee.cents;
        return { id: stop.shopId, name: stop.name, feeCents: fee.cents, currency: fee.currency };
      });
      const single = new Set(shops.map((shop) => shop.currency)).size === 1;
      return {
        key: mission.id,
        shops,
        /** Null : boutiques en monnaies différentes, voir le détail. */
        feeCents: single ? shops.reduce((sum, shop) => sum + shop.feeCents, 0) : null,
        currency: single ? shops[0]!.currency : null,
        distanceKm: mission.distanceKm,
        etaMinutes: mission.etaMinutes,
        courier: Boolean(mission.courier),
        selfDelivery: mission.selfDelivery,
      };
    });
    const collectViews = collects.map((plan) => {
      const fee = inShopMoney(plan.lead.shopId, plan.feeUsdCents);
      shippingCents += fee.cents;
      return {
        key: plan.id,
        shops: plan.members.map((shop) => shop.name),
        lead: plan.lead.name,
        from: plan.fromCity,
        to: plan.toCity,
        feeCents: fee.cents,
        currency: fee.currency,
        savingCents: inShopMoney(plan.lead.shopId, plan.savingUsdCents).cents,
      };
    });
    return NextResponse.json({ missions: missionViews, collects: collectViews, unavailable, shippingCents });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Calcul de la livraison impossible";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
