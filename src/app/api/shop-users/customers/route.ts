import { NextResponse } from "next/server";
import { shopPeopleAccess } from "@/lib/people/access";
import { jsonError, peopleRoute } from "@/lib/people/http";
import { listCustomers, parseListParams } from "@/lib/people/queries";

/** GET ?shopId=&q=&status=&joined=&page= — clients de la boutique, paginés. */
export function GET(req: Request) {
  return peopleRoute("read", async (userId) => {
    const search = new URL(req.url).searchParams;
    const access = await shopPeopleAccess(userId, search.get("shopId"));
    if (!access.ok) return jsonError(access.status, access.error);
    return NextResponse.json(await listCustomers(access.shop.id, parseListParams(search)));
  });
}
