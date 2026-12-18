import { NextResponse } from "next/server";
import { shopPeopleAccess } from "@/lib/people/access";
import { jsonError, peopleRoute } from "@/lib/people/http";
import { customerDetail } from "@/lib/people/queries";

type Ctx = { params: Promise<{ userId: string }> };

/**
 * GET ?shopId= — fiche d'un client. 404 si la personne n'a jamais acheté dans
 * cette boutique : on ne révèle rien d'un compte qui n'est pas son client.
 */
export function GET(req: Request, ctx: Ctx) {
  return peopleRoute("read", async (userId) => {
    const { userId: customerId } = await ctx.params;
    const access = await shopPeopleAccess(userId, new URL(req.url).searchParams.get("shopId"));
    if (!access.ok) return jsonError(access.status, access.error);
    const customer = await customerDetail(access.shop.id, customerId);
    if (!customer) return jsonError(404, "Client introuvable", "NOT_FOUND");
    return NextResponse.json({ customer });
  });
}
