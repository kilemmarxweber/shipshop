import { NextResponse } from "next/server";
import { shopPeopleAccess } from "@/lib/people/access";
import { jsonError, peopleRoute } from "@/lib/people/http";
import { courierDetail } from "@/lib/people/queries";

type Ctx = { params: Promise<{ id: string }> };

/** GET ?shopId= — fiche livreur vue par la boutique (ses courses à elle seulement). */
export function GET(req: Request, ctx: Ctx) {
  return peopleRoute("read", async (userId) => {
    const { id } = await ctx.params;
    const access = await shopPeopleAccess(userId, new URL(req.url).searchParams.get("shopId"));
    if (!access.ok) return jsonError(access.status, access.error);
    const courier = await courierDetail(id, { shopId: access.shop.id });
    if (!courier) return jsonError(404, "Livreur introuvable", "NOT_FOUND");
    return NextResponse.json({ courier, canManage: false });
  });
}
