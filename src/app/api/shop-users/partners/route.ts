import { NextResponse } from "next/server";
import { shopPeopleAccess } from "@/lib/people/access";
import { jsonError, peopleRoute } from "@/lib/people/http";
import { listShopPartners, parseListParams } from "@/lib/people/queries";

/** GET ?shopId=&q=&status=&joined=&page= — partenaires dont les livreurs travaillent avec la boutique. */
export function GET(req: Request) {
  return peopleRoute("read", async (userId) => {
    const search = new URL(req.url).searchParams;
    const access = await shopPeopleAccess(userId, search.get("shopId"));
    if (!access.ok) return jsonError(access.status, access.error);
    return NextResponse.json(await listShopPartners(access.shop.id, parseListParams(search)));
  });
}
