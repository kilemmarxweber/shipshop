/**
 * GET /api/growth/creator/earnings — ShopCreator : gains du promoteur.
 * { opens, orders, totals: { currency, confirmedCents, pendingCents }[], sales }
 */
import { NextResponse } from "next/server";

import { creatorFailure, unauthenticated } from "@/lib/creator/creator.http";
import { creatorEarnings } from "@/lib/creator/creator.server";
import { enforceApiSecurity } from "@/lib/security/guard";
import { getSession } from "@/lib/session";

export async function GET(request: Request) {
  const session = await getSession();
  if (!session) return unauthenticated();
  const blocked = await enforceApiSecurity({ request, bucket: "growth", session });
  if (blocked) return blocked;
  try {
    return NextResponse.json(await creatorEarnings(session.user.id), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return creatorFailure(error, "Gains indisponibles");
  }
}
