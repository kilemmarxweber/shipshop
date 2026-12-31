/**
 * GET /api/shops/:slug/promoters — ShopCreator : promoteurs qui demandent à
 * présenter la boutique en live, et ceux déjà acceptés. Droit promo.manage.
 */
import { NextResponse } from "next/server";

import { teamShopId } from "@/lib/business/team.server";
import { creatorFailure, unauthenticated } from "@/lib/creator/creator.http";
import { listShopPromoters } from "@/lib/creator/creator.server";
import { assertCanManageShop } from "@/lib/shop-access";
import { getSession } from "@/lib/session";

export async function GET(_request: Request, { params }: { params: Promise<{ slug: string }> }) {
  const session = await getSession();
  if (!session) return unauthenticated();
  const shopId = await teamShopId((await params).slug);
  if (!shopId) return NextResponse.json({ error: "Business introuvable" }, { status: 404 });
  const access = await assertCanManageShop(session.user.id, shopId, "promo.manage");
  if (!access.ok) return NextResponse.json({ error: "Accès refusé" }, { status: access.status === 404 ? 404 : 403 });
  try {
    return NextResponse.json({
      shop: { id: access.shop.id, name: access.shop.name, slug: access.shop.slug },
      promoters: await listShopPromoters(shopId),
    });
  } catch (error) {
    return creatorFailure(error, "Promoteurs indisponibles");
  }
}
