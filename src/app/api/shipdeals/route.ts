import { NextResponse } from "next/server";
import { z } from "zod";
import { isInsufficientFunds } from "@/lib/checkout";
import { prisma, withDbRetry } from "@/lib/prisma";
import { getSession } from "@/lib/session";
import {
  createSellerOffer,
  dealInclude,
  isShipDealError,
  notifyShipDealParties,
  serializeShipDeal,
  shipDealPaymentUrl,
} from "@/lib/shipdeal";
import { formatMoney, parseCurrency } from "@/lib/money";

const createSchema = z.object({
  conversationId: z.string().min(1),
  productId: z.string().min(1),
  negotiatedCents: z.number().int().min(0),
  quantity: z.number().int().min(1).max(100).optional(),
  shippingCents: z.number().int().min(0).max(10_000_000).optional(),
  note: z.string().max(1000).optional().nullable(),
  expiresAt: z.string().datetime().optional().nullable(),
  send: z.boolean().optional(),
});

export async function GET(req: Request) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }

  const url = new URL(req.url);
  const role = url.searchParams.get("role") === "buyer" ? "buyer" : "seller";
  const conversationId = url.searchParams.get("conversationId");
  const status = url.searchParams.get("status");

  const where =
    role === "buyer"
      ? { buyerUserId: session.user.id }
      : { sellerUserId: session.user.id };

  const deals = await withDbRetry(() =>
    prisma.shipDeal.findMany({
      where: {
        ...where,
        ...(conversationId ? { conversationId } : {}),
        ...(status ? { status: status as never } : {}),
      },
      orderBy: { createdAt: "desc" },
      take: 100,
      include: dealInclude(),
    }),
  );

  return NextResponse.json({
    deals: deals.map(serializeShipDeal),
  });
}

export async function POST(req: Request) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "JSON invalide" }, { status: 400 });
  }

  const parsed = createSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Données invalides" }, { status: 400 });
  }

  const input = parsed.data;
  const expiresAt = input.expiresAt ? new Date(input.expiresAt) : null;
  if (expiresAt && expiresAt.getTime() <= Date.now()) {
    return NextResponse.json(
      { error: "La date d’expiration doit être dans le futur" },
      { status: 400 },
    );
  }

  try {
    const deal = await withDbRetry(() =>
      prisma.$transaction((tx) =>
        createSellerOffer(tx, {
          conversationId: input.conversationId,
          sellerUserId: session.user.id,
          productId: input.productId,
          negotiatedCents: input.negotiatedCents,
          quantity: input.quantity,
          shippingCents: input.shippingCents,
          note: input.note,
          expiresAt,
          send: input.send,
        }),
      ),
    );

    const money = formatMoney(
      deal.negotiatedCents,
      parseCurrency(deal.currency),
    );
    await notifyShipDealParties({
      buyerUserId: deal.buyerUserId,
      sellerUserId: deal.sellerUserId,
      title: "ShipDeal privé",
      body: `Offre personnalisée à ${money}. Lien réservé à cet acheteur.`,
      href: shipDealPaymentUrl(deal.token),
      to: "buyer",
    });
    await notifyShipDealParties({
      buyerUserId: deal.buyerUserId,
      sellerUserId: deal.sellerUserId,
      title: "ShipDeal envoyé",
      body: `Votre offre à ${money} a été envoyée.`,
      href: `/shops/shipdeals`,
      to: "seller",
    });

    return NextResponse.json({ deal: serializeShipDeal(deal) }, { status: 201 });
  } catch (error) {
    if (isShipDealError(error)) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: error.status ?? 400 },
      );
    }
    if (isInsufficientFunds(error)) {
      return NextResponse.json({ error: error.message }, { status: 402 });
    }
    console.error("[shipdeals] create", error);
    return NextResponse.json({ error: "Création impossible" }, { status: 500 });
  }
}
