import { NextResponse } from "next/server";
import { partnerAccess } from "@/lib/people/access";
import { jsonError, peopleRoute } from "@/lib/people/http";
import { listPartnerShipments } from "@/lib/shipments/service";

type Ctx = { params: Promise<{ id: string }> };

/** GET ?scope=open|done — colis d'autres villes confiés à ce partenaire, et ses points de retrait. */
export function GET(req: Request, ctx: Ctx) {
  return peopleRoute("read", async (userId) => {
    const { id } = await ctx.params;
    const access = await partnerAccess(userId, id);
    if (!access.ok) return jsonError(access.status, access.error);
    const scope = new URL(req.url).searchParams.get("scope") === "done" ? "done" : "open";
    return NextResponse.json(await listPartnerShipments(id, scope));
  });
}
