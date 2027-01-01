import { NextResponse } from "next/server";
import { partnerAccess } from "@/lib/people/access";
import { jsonError, peopleRoute, readJson } from "@/lib/people/http";
import {
  isPartnerOwner,
  memberRoleSchema,
  removePartnerMember,
  setPartnerMemberRole,
} from "@/lib/people/partners";

type Ctx = { params: Promise<{ id: string; memberId: string }> };

/** PATCH { role: owner | manager } — owner du partenaire ou équipe Kuetu Shop. */
export function PATCH(req: Request, ctx: Ctx) {
  return peopleRoute("write", async (userId) => {
    const { id, memberId } = await ctx.params;
    const access = await partnerAccess(userId, id);
    if (!access.ok) return jsonError(access.status, access.error);
    if (!isPartnerOwner(access)) return jsonError(403, "Réservé à l'owner du partenaire", "OWNER_ONLY");
    const input = memberRoleSchema.parse(await readJson(req));
    const member = await setPartnerMemberRole(userId, id, memberId, input);
    return NextResponse.json({ member: { id: member.id, role: member.role } });
  });
}

/** DELETE — retire l'accès à l'espace partenaire ; le compte Kuetu Shop reste. */
export function DELETE(_req: Request, ctx: Ctx) {
  return peopleRoute("write", async (userId) => {
    const { id, memberId } = await ctx.params;
    const access = await partnerAccess(userId, id);
    if (!access.ok) return jsonError(access.status, access.error);
    if (!isPartnerOwner(access)) return jsonError(403, "Réservé à l'owner du partenaire", "OWNER_ONLY");
    await removePartnerMember(userId, id, memberId);
    return NextResponse.json({ ok: true });
  });
}
