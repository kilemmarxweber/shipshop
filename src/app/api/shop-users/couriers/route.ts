import { NextResponse } from "next/server";
import { shopPeopleAccess } from "@/lib/people/access";
import { jsonError, peopleRoute } from "@/lib/people/http";
import { listShopCouriers, parseListParams } from "@/lib/people/queries";

/**
 * GET ?shopId=&q=&status=&joined=&kind=&page= — livreurs qui travaillent avec
 * la boutique (affectés ou ayant livré pour elle). Lecture seule.
 */
export function GET(req: Request) {
  return peopleRoute("read", async (userId) => {
    const search = new URL(req.url).searchParams;
    const access = await shopPeopleAccess(userId, search.get("shopId"));
    if (!access.ok) return jsonError(access.status, access.error);
    return NextResponse.json(await listShopCouriers(access.shop.id, parseListParams(search)));
  });
}
