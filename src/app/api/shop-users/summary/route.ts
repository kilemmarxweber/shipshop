import { NextResponse } from "next/server";
import { shopPeopleAccess } from "@/lib/people/access";
import { jsonError, peopleRoute } from "@/lib/people/http";
import {
  customerCounts,
  shopCourierCounts,
  shopPartnerCounts,
  shopSellers,
} from "@/lib/people/queries";

/** GET ?shopId= — compteurs des 4 catégories (total / actifs / suspendus). */
export function GET(req: Request) {
  return peopleRoute("read", async (userId) => {
    const shopId = new URL(req.url).searchParams.get("shopId");
    const access = await shopPeopleAccess(userId, shopId);
    if (!access.ok) return jsonError(access.status, access.error);
    const [sellers, customers, couriers, partners] = await Promise.all([
      shopSellers(access.shop.id),
      customerCounts(access.shop.id),
      shopCourierCounts(access.shop.id),
      shopPartnerCounts(access.shop.id),
    ]);
    return NextResponse.json({
      shop: { id: access.shop.id, name: access.shop.name, logoUrl: access.shop.logoUrl },
      canManageCouriers: access.isPlatform,
      counts: { sellers: sellers.counts, customers, couriers, partners },
    });
  });
}
