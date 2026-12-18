import { NextResponse } from "next/server";
import { shopPeopleAccess } from "@/lib/people/access";
import { jsonError, peopleRoute } from "@/lib/people/http";
import { partnerDetail } from "@/lib/people/queries";

type Ctx = { params: Promise<{ id: string }> };

/** GET ?shopId= — fiche partenaire vue par la boutique (lecture seule). */
export function GET(req: Request, ctx: Ctx) {
  return peopleRoute("read", async (userId) => {
    const { id } = await ctx.params;
    const access = await shopPeopleAccess(userId, new URL(req.url).searchParams.get("shopId"));
    if (!access.ok) return jsonError(access.status, access.error);
    const partner = await partnerDetail(id, { shopId: access.shop.id, manage: false });
    if (!partner) return jsonError(404, "Partenaire introuvable", "NOT_FOUND");
    return NextResponse.json({ partner, role: "shop" });
  });
}
