import { NextResponse } from "next/server";
import { z } from "zod";
import { SHOP_ROLES } from "@/lib/business/roles";
import { changeRole, removeMember, TeamError, teamErrorBody, teamShopId as shopIdOf } from "@/lib/business/team.server";
import { getSession } from "@/lib/session";

const roleSchema = z.object({ role: z.enum(SHOP_ROLES) });
type Ctx = { params: Promise<{ slug: string; memberId: string }> };

function failed(error: unknown, fallback: string) {
  if (error instanceof TeamError) return NextResponse.json(teamErrorBody(error), { status: error.status });
  if (error instanceof z.ZodError) return NextResponse.json({ error: "Rôle inconnu", code: "INVALID" }, { status: 400 });
  console.error("[shops/team/member]", error);
  return NextResponse.json({ error: fallback }, { status: 500 });
}

/** Change le rôle d'un équipier (ou d'une invitation en attente). */
export async function PATCH(req: Request, { params }: Ctx) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  try {
    const { slug, memberId } = await params;
    const shopId = await shopIdOf(slug);
    if (!shopId) return NextResponse.json({ error: "Boutique introuvable" }, { status: 404 });
    const { role } = roleSchema.parse(await req.json());
    return NextResponse.json({ member: await changeRole(session.user.id, shopId, memberId, role) });
  } catch (error) {
    return failed(error, "Rôle non modifié");
  }
}

/** Retire un équipier, annule une invitation, ou quitte l'équipe soi-même. */
export async function DELETE(_req: Request, { params }: Ctx) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  try {
    const { slug, memberId } = await params;
    const shopId = await shopIdOf(slug);
    if (!shopId) return NextResponse.json({ error: "Boutique introuvable" }, { status: 404 });
    return NextResponse.json(await removeMember(session.user.id, shopId, memberId));
  } catch (error) {
    return failed(error, "Retrait impossible");
  }
}
