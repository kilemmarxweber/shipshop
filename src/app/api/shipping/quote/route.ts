import { NextResponse } from "next/server";
import { z } from "zod";
import { findBestCourier } from "@/lib/courier-match";
import { prisma, withDbRetry } from "@/lib/prisma";
import { deliveryCents, parseCurrency } from "@/lib/money";
import { estimateWeight } from "@/lib/product-measures";
import { getSession } from "@/lib/session";
import { planDelivery } from "@/lib/shipments/plan";
import { quoteShipping, ShippingUnavailableError } from "@/lib/shipping";

const schema = z.object({
  shopId: z.string().min(1),
  cityId: z.string().max(80).optional().nullable(),
  city: z.string().optional().nullable(),
  commune: z.string().optional().nullable(),
  lat: z.number().optional().nullable(),
  lng: z.number().optional().nullable(),
  busStopName: z.string().max(120).optional().nullable(),
  /** L'app sait proposer l'envoi vers une autre ville (sinon : refus habituel). */
  transport: z.boolean().default(false),
  /** L'acheteur demande un transport sur devis (aucune route ouverte). */
  onQuote: z.boolean().default(false),
  /** Articles du colis, pour estimer son poids et le prix du transport. */
  items: z
    .array(z.object({ productId: z.string().min(1).max(80), quantity: z.number().int().min(1).max(999) }))
    .max(100)
    .default([]),
  /** Sans articles (demandes « recherche ») : monnaie qui sera débitée. */
  currency: z.string().max(8).optional(),
});

/** Poids connu des articles de cette boutique, quantités comprises. */
async function weighItems(shopId: string, items: { productId: string; quantity: number }[]) {
  if (items.length === 0) return null;
  const products = await withDbRetry(() =>
    prisma.product.findMany({
      where: { shopId, id: { in: items.map((item) => item.productId) } },
      select: { id: true, weightGrams: true },
    }),
  );
  return estimateWeight(
    products.map((product) => ({
      weightGrams: product.weightGrams,
      quantity: items.reduce((sum, item) => sum + (item.productId === product.id ? item.quantity : 0), 0),
    })),
  );
}

/** Monnaie des articles demandés : le prix affiché est celui qui sera débité. */
function pricedItem(shopId: string, items: { productId: string }[]) {
  if (items.length === 0) return null;
  return withDbRetry(() =>
    prisma.product.findFirst({
      where: { shopId, id: { in: items.map((item) => item.productId) } },
      select: { currency: true, shop: { select: { fxCdfPerUsd: true, fxKwPerUsd: true } } },
    }),
  );
}

export async function GET() {
  const zones = await withDbRetry(() =>
    prisma.deliveryZone.findMany({
      where: { isActive: true },
      orderBy: [{ kind: "asc" }, { commune: "asc" }],
    }),
  );
  return NextResponse.json({ zones });
}

export async function POST(req: Request) {
  try {
    const parsed = schema.parse(await req.json());
    // Client connecté : la société annoncée reste la sienne le temps de payer.
    const session = await getSession();
    const body = { ...parsed, buyerId: session?.user.id ?? null, holdPrice: true };
    const estimatedWeight = body.transport ? await weighItems(body.shopId, body.items) : null;
    const plan = body.transport
      ? await planDelivery(body, estimatedWeight?.grams ? [{ weightGrams: estimatedWeight.grams }] : null, body.onQuote)
      : { local: await quoteShipping(body), trip: null };
    if (plan.trip) {
      return NextResponse.json({ quote: null, courier: null, transport: { ...plan.trip, estimatedWeight } });
    }
    const quote = plan.local;

    let courier: {
      id: string;
      name: string;
      phone: string;
      address: string | null;
      lat: number;
      lng: number;
      distanceKm: number;
      etaMinutes: number;
      etaText: string;
    } | null = null;

    if (
      typeof quote.destLat === "number" &&
      typeof quote.destLng === "number" &&
      Number.isFinite(quote.destLat) &&
      Number.isFinite(quote.destLng)
    ) {
      const best = await findBestCourier({
        destLat: quote.destLat,
        destLng: quote.destLng,
        commune: quote.commune ?? body.commune,
        remoteZone: quote.kind === "REMOTE",
        shopId: body.shopId,
        zoneId: quote.zoneId,
        companyId: quote.deliveryCompanyId,
        shopOnly: quote.provider === "SHOP",
      });
      if (best) {
        courier = {
          id: best.courier.id,
          name: best.courier.name,
          phone: best.courier.phone,
          address: best.courier.address,
          lat: best.courier.lat,
          lng: best.courier.lng,
          distanceKm: best.eta.distanceKm,
          etaMinutes: best.eta.etaMinutes,
          etaText: best.eta.etaText,
        };
      }
    }

    // Sans articles ni monnaie demandée : le prix reste affiché en USD.
    let item = await pricedItem(body.shopId, body.items);
    if (!item && body.currency) {
      const shop = await withDbRetry(() =>
        prisma.shop.findUnique({
          where: { id: body.shopId },
          select: { fxCdfPerUsd: true, fxKwPerUsd: true },
        }),
      );
      if (shop) item = { currency: body.currency, shop };
    }
    const priced = item
      ? {
          ...quote,
          shippingCents: deliveryCents(quote.shippingCents, item.currency, item.shop),
          currency: parseCurrency(item.currency),
        }
      : { ...quote, currency: "USD" };
    return NextResponse.json({ quote: priced, courier });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Devis transport impossible";
    // `code` : l'app distingue « ville non desservie » d'une erreur de saisie.
    const code = error instanceof ShippingUnavailableError ? error.code : undefined;
    const canRequestQuote =
      error instanceof ShippingUnavailableError && error.canRequestQuote ? true : undefined;
    return NextResponse.json({ error: message, code, canRequestQuote }, { status: 400 });
  }
}
