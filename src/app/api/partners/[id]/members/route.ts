import { NextResponse } from "next/server";
import { partnerAccess } from "@/lib/people/access";
import { jsonError, peopleRoute, readJson } from "@/lib/people/http";
import { addMemberSchema, addPartnerMember, isPartnerOwner } from "@/lib/people/partners";

type Ctx = { params: Promise<{ id: string }> };

/** POST { phone, role } — donne l'accès à l'espace partenaire (owner du partenaire ou équipe Kuetu Shop). */
export function POST(req: Request, ctx: Ctx) {
  return peopleRoute("write", async (userId) => {
    const { id } = await ctx.params;
    const access = await partnerAccess(userId, id);
    if (!access.ok) return jsonError(access.status, access.error);
    if (!isPartnerOwner(access)) return jsonError(403, "Réservé à l'owner du partenaire", "OWNER_ONLY");
    const input = addMemberSchema.parse(await readJson(req));
    const member = await addPartnerMember(userId, id, input);
    return NextResponse.json({ member: { id: member.id, role: member.role } }, { status: 201 });
  });
}
