import { NextResponse } from "next/server";
import { prisma, withDbRetry } from "@/lib/prisma";
import { getSession } from "@/lib/session";
import {
  assertBuyerOfDeal,
  dealInclude,
  isShipDealError,
  markExpiredIfNeeded,
  recordShipDealEvent,
  serializeShipDeal,
  shipDealError,
} from "@/lib/shipdeal";

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ token: string }> },
) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }

  const { token } = await params;

  try {
    const deal = await withDbRetry(async () => {
      const row = await prisma.shipDeal.findUnique({
        where: { token },
        include: dealInclude(),
      });
      if (!row) throw shipDealError("Offre introuvable", "NOT_FOUND", 404);

      // Possession du lien ≠ autorisation : identité obligatoire
      assertBuyerOfDeal(session.user.id, row);

      return prisma.$transaction(async (tx) => {
        const fresh = await markExpiredIfNeeded(tx, row);
        await recordShipDealEvent(tx, {
          shipDealId: row.id,
          type: "VIEWED",
          actorUserId: session.user.id,
        });
        if (fresh.status !== row.status) {
          return tx.shipDeal.findUniqueOrThrow({
            where: { id: row.id },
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
    console.error("[shipdeals] token get", error);
    return NextResponse.json({ error: "Lecture impossible" }, { status: 500 });
  }
}
