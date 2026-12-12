import { NextResponse } from "next/server";
import { z } from "zod";
import { formatMoney, parseCurrency } from "@/lib/money";
import { prisma, withDbRetry } from "@/lib/prisma";
import { getSession } from "@/lib/session";
import {
  counterShipDeal,
  isShipDealError,
  notifyShipDealParties,
  serializeShipDeal,
  shipDealPaymentUrl,
} from "@/lib/shipdeal";

const schema = z.object({
  proposedCents: z.number().int().min(0),
  quantity: z.number().int().min(1).max(100).optional(),
  note: z.string().max(1000).optional().nullable(),
});

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }

  const { id } = await params;
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "JSON invalide" }, { status: 400 });
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Données invalides" }, { status: 400 });
  }

  try {
    const deal = await withDbRetry(() =>
      prisma.$transaction((tx) =>
        counterShipDeal(tx, {
          dealId: id,
          userId: session.user.id,
          proposedCents: parsed.data.proposedCents,
          quantity: parsed.data.quantity,
          note: parsed.data.note,
        }),
      ),
    );

    const money = formatMoney(
      deal.negotiatedCents,
      parseCurrency(deal.currency),
    );
    const isBuyer = deal.buyerUserId === session.user.id;
    await notifyShipDealParties({
      buyerUserId: deal.buyerUserId,
      sellerUserId: deal.sellerUserId,
      text: {
        title: isBuyer ? "shipdealCounterTitle" : "shipdealNewOfferTitle",
        body: "shipdealProposalBody",
        vars: { money },
      },
      href: isBuyer ? `/shops/shipdeals` : shipDealPaymentUrl(deal.token),
      to: isBuyer ? "seller" : "buyer",
      dedupeKey: `shipdeal:${deal.id}:nego:${deal.negotiations.length}`,
    });

    return NextResponse.json({ deal: serializeShipDeal(deal) });
  } catch (error) {
    if (isShipDealError(error)) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: error.status ?? 400 },
      );
    }
    console.error("[shipdeals] counter", error);
    return NextResponse.json({ error: "Contre-proposition impossible" }, { status: 500 });
  }
}
