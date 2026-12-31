import { NextResponse } from "next/server";
import { myInvitations } from "@/lib/business/team.server";
import { getSession } from "@/lib/session";

/** Invitations à rejoindre une équipe, en attente de réponse. */
export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  try {
    return NextResponse.json({ invitations: await myInvitations(session.user.id) });
  } catch (error) {
    console.error("[team-invitations]", error);
    return NextResponse.json({ error: "Invitations indisponibles", invitations: [] }, { status: 500 });
  }
}
