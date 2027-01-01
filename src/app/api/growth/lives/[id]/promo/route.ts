/**
 * GET /api/growth/lives/[id]/promo — écran du promoteur pendant son direct :
 * commandes venues de ce live, commission en attente et catalogue à montrer.
 */
import { NextResponse } from "next/server";

import { creatorFailure, unauthenticated } from "@/lib/creator/creator.http";
import { promoterLive } from "@/lib/creator/promoter-live.server";
import { enforceApiSecurity } from "@/lib/security/guard";
import { getSession } from "@/lib/session";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session) return unauthenticated();
  const blocked = await enforceApiSecurity({ request, bucket: "growth", session });
  if (blocked) return blocked;
  try {
    return NextResponse.json(await promoterLive(session.user.id, (await params).id));
  } catch (error) {
    return creatorFailure(error, "Direct indisponible");
  }
}
