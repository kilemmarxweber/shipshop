import { NextResponse } from "next/server";
import { partnerAccess } from "@/lib/people/access";
import { jsonError, peopleRoute, readJson } from "@/lib/people/http";
import { addMemberSchema, addPartnerMember } from "@/lib/people/partners";

type Ctx = { params: Promise<{ id: string }> };

/** POST { phone, role } — donne l'accès à l'espace partenaire (équipe ShipShop). */
export function POST(req: Request, ctx: Ctx) {
  return peopleRoute("write", async (userId) => {
    const { id } = await ctx.params;
    const access = await partnerAccess(userId, id);
    if (!access.ok) return jsonError(access.status, access.error);
    if (access.role !== "platform") return jsonError(403, "Réservé à l'équipe ShipShop", "FORBIDDEN");
    const input = addMemberSchema.parse(await readJson(req));
    const member = await addPartnerMember(userId, id, input);
    return NextResponse.json({ member: { id: member.id, role: member.role } }, { status: 201 });
  });
}
