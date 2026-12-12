import { NextResponse } from "next/server";
import { prisma, withDbRetry } from "@/lib/prisma";
import { getSession } from "@/lib/session";
import {
  dealInclude,
  isShipDealError,
  notifyShipDealParties,
  rejectShipDeal,
  serializeShipDeal,
} from "@/lib/shipdeal";

export async function POST(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }

  const { id } = await params;

  try {
    await withDbRetry(() =>
      prisma.$transaction((tx) =>
        rejectShipDeal(tx, { dealId: id, userId: session.user.id }),
      ),
    );
    const deal = await withDbRetry(() =>
      prisma.shipDeal.findUniqueOrThrow({
        where: { id },
        include: dealInclude(),
      }),
    );

    const isBuyer = deal.buyerUserId === session.user.id;
    await notifyShipDealParties({
      buyerUserId: deal.buyerUserId,
      sellerUserId: deal.sellerUserId,
      text: { title: "shipdealRejectedTitle", body: "shipdealRejectedBody" },
      href: isBuyer ? `/shops/shipdeals` : undefined,
      to: isBuyer ? "seller" : "buyer",
      dedupeKey: `shipdeal:${deal.id}:rejected`,
    });

    return NextResponse.json({ deal: serializeShipDeal(deal) });
  } catch (error) {
    if (isShipDealError(error)) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: error.status ?? 400 },
      );
    }
    console.error("[shipdeals] reject", error);
    return NextResponse.json({ error: "Refus impossible" }, { status: 500 });
  }
}
