import { NextResponse } from "next/server";
import { prisma, withDbRetry } from "@/lib/prisma";
import { getSession } from "@/lib/session";
import {
  cancelShipDeal,
  dealInclude,
  isShipDealError,
  notifyShipDealParties,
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
        cancelShipDeal(tx, { dealId: id, sellerUserId: session.user.id }),
      ),
    );
    const deal = await withDbRetry(() =>
      prisma.shipDeal.findUniqueOrThrow({
        where: { id },
        include: dealInclude(),
      }),
    );

    await notifyShipDealParties({
      buyerUserId: deal.buyerUserId,
      sellerUserId: deal.sellerUserId,
      text: { title: "shipdealCancelledTitle", body: "shipdealCancelledBody" },
      to: "buyer",
      dedupeKey: `shipdeal:${deal.id}:cancelled`,
    });

    return NextResponse.json({ deal: serializeShipDeal(deal) });
  } catch (error) {
    if (isShipDealError(error)) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: error.status ?? 400 },
      );
    }
    console.error("[shipdeals] cancel", error);
    return NextResponse.json({ error: "Annulation impossible" }, { status: 500 });
  }
}
