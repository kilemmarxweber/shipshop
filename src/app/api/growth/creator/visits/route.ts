/**
 * POST /api/growth/creator/visits — ShopCreator : l'acheteur a ouvert le lien
 * d'un promoteur (`code`) ou un produit dans son live (`liveId`).
 * Corps : { productId, code?, liveId?, ageMs }. Refus 400/422 : l'app oublie l'ouverture.
 */
import { NextResponse } from "next/server";

import { visitBodySchema } from "@/lib/creator/creator";
import { creatorFailure, unauthenticated } from "@/lib/creator/creator.http";
import { recordVisit } from "@/lib/creator/creator.server";
import { prisma } from "@/lib/prisma";
import { enforceApiSecurity } from "@/lib/security/guard";
import { getSession } from "@/lib/session";

export async function POST(request: Request) {
  const session = await getSession();
  if (!session) return unauthenticated();
  const blocked = await enforceApiSecurity({ request, bucket: "growth", session });
  if (blocked) return blocked;
  const parsed = visitBodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Ouverture invalide", code: "INVALID_VISIT" }, { status: 400 });
  }
  try {
    return NextResponse.json({ ok: true, ...(await recordVisit(prisma, session.user.id, parsed.data)) });
  } catch (error) {
    return creatorFailure(error, "Ouverture non enregistrée");
  }
}
