import { NextResponse } from "next/server";
import { companyEntries } from "@/lib/company-wallet/read";
import { partnerAccess } from "@/lib/people/access";
import { jsonError, peopleRoute } from "@/lib/people/http";

type Ctx = { params: Promise<{ id: string }> };

/** GET ?page= — mouvements du portefeuille de la société. */
export function GET(req: Request, ctx: Ctx) {
  return peopleRoute("read", async (userId) => {
    const { id } = await ctx.params;
    const access = await partnerAccess(userId, id);
    if (!access.ok) return jsonError(access.status, access.error);
    const asked = Number.parseInt(new URL(req.url).searchParams.get("page") ?? "1", 10) || 1;
    return NextResponse.json(await companyEntries(id, Math.min(500, Math.max(1, asked))));
  });
}
