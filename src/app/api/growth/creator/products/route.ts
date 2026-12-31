/**
 * GET /api/growth/creator/products — ShopCreator : produits à promouvoir.
 * Actifs, en stock, avec commission, hors des boutiques du compte.
 */
import { NextResponse } from "next/server";

import { creatorCodeOf } from "@/lib/creator/creator";
import { creatorFailure, unauthenticated } from "@/lib/creator/creator.http";
import { listPromoProducts } from "@/lib/creator/creator.server";
import { enforceApiSecurity } from "@/lib/security/guard";
import { getSession } from "@/lib/session";

export async function GET(request: Request) {
  const session = await getSession();
  if (!session) return unauthenticated();
  const blocked = await enforceApiSecurity({ request, bucket: "growth", session });
  if (blocked) return blocked;
  try {
    return NextResponse.json({
      // Code à mettre dans les liens (`?via=`) ; null pour un ancien compte d'essai.
      code: creatorCodeOf(session.user.id),
      products: await listPromoProducts(session.user.id),
    });
  } catch (error) {
    return creatorFailure(error, "Produits indisponibles");
  }
}
