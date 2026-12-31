import { NextResponse } from "next/server";
import { z } from "zod";
import { SHOP_ROLES } from "@/lib/business/roles";
import { inviteMember, listTeam, TeamError, teamErrorBody, teamShopId as shopIdOf } from "@/lib/business/team.server";
import { getSession } from "@/lib/session";

const inviteSchema = z.object({
  /** Téléphone avec indicatif (+243…) ou e-mail d'un compte Kuetu Shop. */
  contact: z.string().trim().min(3).max(120),
  role: z.enum(SHOP_ROLES),
});

function failed(error: unknown, fallback: string) {
  if (error instanceof TeamError) return NextResponse.json(teamErrorBody(error), { status: error.status });
  if (error instanceof z.ZodError) {
    return NextResponse.json({ error: "Choisis un rôle et indique un contact", code: "INVALID" }, { status: 400 });
  }
  console.error("[shops/team]", error);
  return NextResponse.json({ error: fallback }, { status: 500 });
}

/** Équipe de la boutique : propriétaire et administrateurs. */
export async function GET(_req: Request, { params }: { params: Promise<{ slug: string }> }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  try {
    const shopId = await shopIdOf((await params).slug);
    if (!shopId) return NextResponse.json({ error: "Boutique introuvable" }, { status: 404 });
    return NextResponse.json(await listTeam(session.user.id, shopId));
  } catch (error) {
    return failed(error, "Équipe indisponible");
  }
}

/** Invite un compte existant ; il n'a aucun droit avant d'accepter. */
export async function POST(req: Request, { params }: { params: Promise<{ slug: string }> }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  try {
    const shopId = await shopIdOf((await params).slug);
    if (!shopId) return NextResponse.json({ error: "Boutique introuvable" }, { status: 404 });
    const body = inviteSchema.parse(await req.json());
    const member = await inviteMember(session.user.id, shopId, body);
    return NextResponse.json({ member }, { status: 201 });
  } catch (error) {
    return failed(error, "Invitation impossible");
  }
}
