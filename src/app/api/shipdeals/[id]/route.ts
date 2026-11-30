import { NextResponse } from "next/server";
import { prisma, withDbRetry } from "@/lib/prisma";
import { getSession } from "@/lib/session";
import {
  dealInclude,
  isShipDealError,
  markExpiredIfNeeded,
  serializeShipDeal,
  shipDealError,
} from "@/lib/shipdeal";

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }

  const { id } = await params;

  try {
    const deal = await withDbRetry(async () => {
      const row = await prisma.shipDeal.findUnique({
        where: { id },
        include: dealInclude(),
      });
      if (!row) throw shipDealError("Offre introuvable", "NOT_FOUND", 404);
      if (
        row.buyerUserId !== session.user.id &&
        row.sellerUserId !== session.user.id &&
        row.shop.ownerUserId !== session.user.id
      ) {
        throw shipDealError("Accès refusé", "FORBIDDEN", 403);
      }
      return prisma.$transaction(async (tx) => {
        const fresh = await markExpiredIfNeeded(tx, row);
        if (fresh.status !== row.status) {
          return tx.shipDeal.findUniqueOrThrow({
            where: { id },
            include: dealInclude(),
          });
        }
        return row;
      });
    });

    return NextResponse.json({ deal: serializeShipDeal(deal) });
  } catch (error) {
    if (isShipDealError(error)) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: error.status ?? 400 },
      );
    }
    console.error("[shipdeals] get", error);
    return NextResponse.json({ error: "Lecture impossible" }, { status: 500 });
  }
}
