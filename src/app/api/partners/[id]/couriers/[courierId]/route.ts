import { NextResponse } from "next/server";
import { partnerAccess } from "@/lib/people/access";
import { jsonError, peopleRoute, readJson } from "@/lib/people/http";
import {
  courierActionSchema,
  partnerCourierAction,
  updateCourierSchema,
  updatePartnerCourier,
} from "@/lib/people/partners";
import { courierDetail } from "@/lib/people/queries";

type Ctx = { params: Promise<{ id: string; courierId: string }> };

/** GET — fiche du livreur (toutes ses courses), s'il appartient au partenaire. */
export function GET(_req: Request, ctx: Ctx) {
  return peopleRoute("read", async (userId) => {
    const { id, courierId } = await ctx.params;
    const access = await partnerAccess(userId, id);
    if (!access.ok) return jsonError(access.status, access.error);
    const courier = await courierDetail(courierId, { companyId: id });
    if (!courier) return jsonError(404, "Livreur introuvable dans ce partenaire", "NOT_FOUND");
    return NextResponse.json({ courier, canManage: true, role: access.role });
  });
}

/** PATCH — informations autorisées et disponibilité. */
export function PATCH(req: Request, ctx: Ctx) {
  return peopleRoute("write", async (userId) => {
    const { id, courierId } = await ctx.params;
    const access = await partnerAccess(userId, id);
    if (!access.ok) return jsonError(access.status, access.error);
    const input = updateCourierSchema.parse(await readJson(req));
    await updatePartnerCourier(userId, id, courierId, input);
    return NextResponse.json({ courier: await courierDetail(courierId, { companyId: id }) });
  });
}

/**
 * POST { action, reason? }
 * - `remove_from_partner` (le livreur redevient indépendant, compte et
 *   historique gardés) ou `release_shop` (rendu à la plateforme) ;
 * - `create_account` : compte Kwetu Shop pour un livreur qui n'en a pas ;
 * - `reset_password` : nouveau mot de passe provisoire (owner, compte créé par
 *   le partenaire uniquement) ;
 * - `suspend` / `reactivate` : équipe Kwetu Shop.
 * Le mot de passe provisoire n'est renvoyé qu'une fois, dans `credentials`.
 */
export function POST(req: Request, ctx: Ctx) {
  return peopleRoute("write", async (userId) => {
    const { id, courierId } = await ctx.params;
    const access = await partnerAccess(userId, id);
    if (!access.ok) return jsonError(access.status, access.error);
    const input = courierActionSchema.parse(await readJson(req));
    const result = await partnerCourierAction(userId, id, courierId, input, access);
    return NextResponse.json({ ok: true, ...result }, { headers: { "Cache-Control": "no-store" } });
  });
}
