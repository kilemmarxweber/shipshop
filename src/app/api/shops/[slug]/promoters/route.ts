/**
 * GET /api/shops/:slug/promoters — ShopCreator : promoteurs qui demandent à
 * présenter la boutique en live, et ceux déjà acceptés, avec la part de chacun.
 * PATCH { promoBps } — part sur les articles en promotion, la même pour tous, en
 * live et par lien (null : la part habituelle). Droit promo.manage.
 */
import { NextResponse } from "next/server";
import { z } from "zod";

import { teamShopId } from "@/lib/business/team.server";
import { promoBpsSchema } from "@/lib/creator/creator";
import { creatorFailure, unauthenticated } from "@/lib/creator/creator.http";
import { listShopPromoters, setShopPromoterPromoBps, shopPromoterPromoBps } from "@/lib/creator/creator.server";
import { assertCanManageShop } from "@/lib/shop-access";
import { getSession } from "@/lib/session";

type Context = { params: Promise<{ slug: string }> };

/** Le Business, si ce compte gère ses promoteurs ; sinon la réponse à rendre. */
async function managedShop(params: Context["params"]) {
  const session = await getSession();
  if (!session) return { refused: unauthenticated() };
  const shopId = await teamShopId((await params).slug);
  if (!shopId) return { refused: NextResponse.json({ error: "Business introuvable" }, { status: 404 }) };
  const access = await assertCanManageShop(session.user.id, shopId, "promo.manage");
  if (!access.ok) {
    return { refused: NextResponse.json({ error: "Accès refusé" }, { status: access.status === 404 ? 404 : 403 }) };
  }
  return { shop: { id: access.shop.id, name: access.shop.name, slug: access.shop.slug } };
}

export async function GET(_request: Request, { params }: Context) {
  const { shop, refused } = await managedShop(params);
  if (refused) return refused;
  try {
    const [promoters, promoBps] = await Promise.all([listShopPromoters(shop.id), shopPromoterPromoBps(shop.id)]);
    return NextResponse.json({ shop: { ...shop, promoBps }, promoters });
  } catch (error) {
    return creatorFailure(error, "Promoteurs indisponibles");
  }
}

const bodySchema = z.object({ promoBps: promoBpsSchema });

export async function PATCH(request: Request, { params }: Context) {
  const { shop, refused } = await managedShop(params);
  if (refused) return refused;
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Part sur les promotions entre 0 et 50 %" }, { status: 400 });
  }
  try {
    return NextResponse.json(await setShopPromoterPromoBps(shop, parsed.data.promoBps));
  } catch (error) {
    return creatorFailure(error, "Taux non enregistré");
  }
}
