import { NextResponse } from "next/server";
import { listPartnerDeliveries, parseDeliveryParams } from "@/lib/delivery/history";
import { partnerAccess } from "@/lib/people/access";
import { jsonError, peopleRoute } from "@/lib/people/http";

type Ctx = { params: Promise<{ id: string }> };

/** GET ?state=ongoing|delivered&from=&to=&page=&courierId= — courses des livreurs du partenaire. */
export function GET(req: Request, ctx: Ctx) {
  return peopleRoute("read", async (userId) => {
    const { id } = await ctx.params;
    const access = await partnerAccess(userId, id);
    if (!access.ok) return jsonError(access.status, access.error);
    const search = new URL(req.url).searchParams;
    return NextResponse.json(
      await listPartnerDeliveries(id, parseDeliveryParams(search), search.get("courierId")),
    );
  });
}
