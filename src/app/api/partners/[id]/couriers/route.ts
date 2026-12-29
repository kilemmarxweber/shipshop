import { NextResponse } from "next/server";
import { partnerAccess } from "@/lib/people/access";
import { jsonError, peopleRoute, readJson } from "@/lib/people/http";
import { addCourierSchema, addPartnerCourier } from "@/lib/people/partners";
import { listPartnerCouriers, parseListParams } from "@/lib/people/queries";

type Ctx = { params: Promise<{ id: string }> };

/** GET ?q=&status=&joined=&kind=&page= — livreurs du partenaire. */
export function GET(req: Request, ctx: Ctx) {
  return peopleRoute("read", async (userId) => {
    const { id } = await ctx.params;
    const access = await partnerAccess(userId, id);
    if (!access.ok) return jsonError(access.status, access.error);
    return NextResponse.json(await listPartnerCouriers(id, parseListParams(new URL(req.url).searchParams)));
  });
}

/**
 * POST — ajoute un livreur à la flotte du partenaire, avec une ou plusieurs
 * zones. Son compte Kwetu Shop est créé s'il n'en a pas : `credentials` (numéro
 * + mot de passe provisoire) n'est renvoyé qu'une fois, pour être transmis.
 */
export function POST(req: Request, ctx: Ctx) {
  return peopleRoute("write", async (userId) => {
    const { id } = await ctx.params;
    const access = await partnerAccess(userId, id);
    if (!access.ok) return jsonError(access.status, access.error);
    const input = addCourierSchema.parse(await readJson(req));
    const result = await addPartnerCourier(userId, id, input);
    return NextResponse.json(result, { status: 201, headers: { "Cache-Control": "no-store" } });
  });
}
