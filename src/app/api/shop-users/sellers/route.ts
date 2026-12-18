import { NextResponse } from "next/server";
import { shopPeopleAccess } from "@/lib/people/access";
import { jsonError, peopleRoute } from "@/lib/people/http";
import { shopSellers } from "@/lib/people/queries";

/**
 * GET ?shopId= — vendeurs de la boutique. Aujourd'hui une boutique n'a qu'un
 * vendeur : son propriétaire (pas d'équipe par boutique dans le schéma).
 */
export function GET(req: Request) {
  return peopleRoute("read", async (userId) => {
    const shopId = new URL(req.url).searchParams.get("shopId");
    const access = await shopPeopleAccess(userId, shopId);
    if (!access.ok) return jsonError(access.status, access.error);
    const { items, counts } = await shopSellers(access.shop.id);
    return NextResponse.json({ items, counts, page: 1, pageSize: items.length, total: items.length, hasMore: false });
  });
}
