import { NextResponse } from "next/server";
import { currentShopFeeBps } from "@/lib/seller-fees";
import { getSession } from "@/lib/session";
import { assertCanManageShop } from "@/lib/shop-access";

/** Taux de commission actuel d'une boutique, pour elle seule. */
export async function GET(req: Request) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }
  const shopId = new URL(req.url).searchParams.get("shopId");
  if (!shopId) {
    return NextResponse.json({ error: "Boutique manquante" }, { status: 400 });
  }
  const access = await assertCanManageShop(session.user.id, shopId);
  if (!access.ok) {
    return NextResponse.json({ error: "Accès refusé" }, { status: access.status });
  }
  return NextResponse.json({ feeBps: await currentShopFeeBps(shopId) });
}
