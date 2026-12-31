/**
 * ShopCreator en live : un promoteur ne présente une boutique qu'après son accord.
 * GET  — boutiques à commission et état de ma demande.
 * POST { shopId } — demander (la boutique est prévenue).
 */
import { NextResponse } from "next/server";
import { z } from "zod";

import { creatorFailure, unauthenticated } from "@/lib/creator/creator.http";
import { promoterShopsFor, requestPromotion } from "@/lib/creator/creator.server";
import { enforceApiSecurity } from "@/lib/security/guard";
import { getSession } from "@/lib/session";

export async function GET(request: Request) {
  const session = await getSession();
  if (!session) return unauthenticated();
  const blocked = await enforceApiSecurity({ request, bucket: "growth", session });
  if (blocked) return blocked;
  try {
    return NextResponse.json({ shops: await promoterShopsFor(session.user.id) });
  } catch (error) {
    return creatorFailure(error, "Business indisponibles");
  }
}

const bodySchema = z.object({ shopId: z.string().trim().min(1).max(64) });

export async function POST(request: Request) {
  const session = await getSession();
  if (!session) return unauthenticated();
  const blocked = await enforceApiSecurity({ request, bucket: "growth", session });
  if (blocked) return blocked;
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Business manquant" }, { status: 400 });
  try {
    return NextResponse.json(await requestPromotion(session.user.id, parsed.data.shopId));
  } catch (error) {
    return creatorFailure(error, "Demande impossible");
  }
}
