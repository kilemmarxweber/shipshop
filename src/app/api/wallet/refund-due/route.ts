import { NextResponse } from "next/server";
import { prisma, withDbRetry } from "@/lib/prisma";
import { getSession } from "@/lib/session";
import { loadRefundDue } from "@/lib/shipdeal-preorder/refund-due";

/**
 * Ce que le vendeur connecté doit rendre pour rembourser ses acheteurs
 * (précommandes annulées et remboursements après remise).
 */
export async function GET() {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }
  const due = await withDbRetry(() => loadRefundDue(prisma, session.user.id));
  return NextResponse.json({
    count: due.count,
    amounts: due.amounts,
    deadline: due.deadline,
    orders: due.orders,
  });
}
