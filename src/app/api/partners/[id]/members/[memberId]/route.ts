import { NextResponse } from "next/server";
import { partnerAccess } from "@/lib/people/access";
import { jsonError, peopleRoute } from "@/lib/people/http";
import { removePartnerMember } from "@/lib/people/partners";

type Ctx = { params: Promise<{ id: string; memberId: string }> };

/** DELETE — retire l'accès à l'espace partenaire ; le compte ShipShop reste. */
export function DELETE(_req: Request, ctx: Ctx) {
  return peopleRoute("write", async (userId) => {
    const { id, memberId } = await ctx.params;
    const access = await partnerAccess(userId, id);
    if (!access.ok) return jsonError(access.status, access.error);
    if (access.role !== "platform") return jsonError(403, "Réservé à l'équipe ShipShop", "FORBIDDEN");
    await removePartnerMember(userId, id, memberId);
    return NextResponse.json({ ok: true });
  });
}
