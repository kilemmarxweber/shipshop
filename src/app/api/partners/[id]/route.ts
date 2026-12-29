import { NextResponse } from "next/server";
import { partnerAccess } from "@/lib/people/access";
import { jsonError, peopleRoute, readJson } from "@/lib/people/http";
import { partnerStatusSchema, setPartnerStatus, updatePartner } from "@/lib/people/partners";
import { partnerDetail } from "@/lib/people/queries";
import { prisma, withDbRetry } from "@/lib/prisma";

type Ctx = { params: Promise<{ id: string }> };

/** GET — fiche complète (A–D) pour l'équipe Kwetu Shop et les responsables du partenaire. */
export function GET(_req: Request, ctx: Ctx) {
  return peopleRoute("read", async (userId) => {
    const { id } = await ctx.params;
    const access = await partnerAccess(userId, id);
    if (!access.ok) return jsonError(access.status, access.error);
    const [partner, zones] = await Promise.all([
      partnerDetail(id, { manage: true }),
      withDbRetry(() =>
        prisma.deliveryZone.findMany({ select: { id: true, commune: true, cityId: true }, orderBy: { commune: "asc" } }),
      ),
    ]);
    if (!partner) return jsonError(404, "Partenaire introuvable", "NOT_FOUND");
    // `memberRole` : owner ou manager (null pour l'équipe Kwetu Shop) — l'app
    // n'affiche les actions d'owner qu'à qui peut les faire ; le serveur
    // les vérifie de toute façon. `detailed` : voir GET /api/partners.
    return NextResponse.json({ partner, zones, role: access.role, memberRole: access.memberRole, detailed: true });
  });
}

/** PATCH — informations (le partenaire : contact et couverture ; Kwetu Shop : tout). */
export function PATCH(req: Request, ctx: Ctx) {
  return peopleRoute("write", async (userId) => {
    const { id } = await ctx.params;
    const access = await partnerAccess(userId, id);
    if (!access.ok) return jsonError(access.status, access.error);
    await updatePartner(userId, id, access.role, await readJson(req));
    return NextResponse.json({ partner: await partnerDetail(id, { manage: true }) });
  });
}

/** POST { action: suspend | reactivate | end, reason? } — statut du partenariat (Kwetu Shop). */
export function POST(req: Request, ctx: Ctx) {
  return peopleRoute("write", async (userId) => {
    const { id } = await ctx.params;
    const access = await partnerAccess(userId, id);
    if (!access.ok) return jsonError(access.status, access.error);
    if (access.role !== "platform") {
      return jsonError(403, "Le statut du partenariat se gère par l'équipe Kwetu Shop", "FORBIDDEN");
    }
    const input = partnerStatusSchema.parse(await readJson(req));
    await setPartnerStatus(userId, id, input);
    return NextResponse.json({ partner: await partnerDetail(id, { manage: true }) });
  });
}
