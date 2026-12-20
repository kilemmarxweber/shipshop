import { NextResponse } from "next/server";
import { companyPerformance } from "@/lib/company-wallet/read";
import { parseDeliveryParams } from "@/lib/delivery/history";
import { partnerAccess } from "@/lib/people/access";
import { jsonError, peopleRoute } from "@/lib/people/http";

type Ctx = { params: Promise<{ id: string }> };

/** GET ?from=&to= — gains de la société et résultats de chaque livreur. */
export function GET(req: Request, ctx: Ctx) {
  return peopleRoute("read", async (userId) => {
    const { id } = await ctx.params;
    const access = await partnerAccess(userId, id);
    if (!access.ok) return jsonError(access.status, access.error);
    const { from, to } = parseDeliveryParams(new URL(req.url).searchParams);
    return NextResponse.json(await companyPerformance(id, { from, to }));
  });
}
