import { NextResponse } from "next/server";
import { z } from "zod";
import { answerInvitation, TeamError, teamErrorBody } from "@/lib/business/team.server";
import { getSession } from "@/lib/session";

const answerSchema = z.object({ action: z.enum(["accept", "decline"]) });

/** L'invité accepte ou refuse. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  try {
    const { id } = await params;
    const { action } = answerSchema.parse(await req.json());
    return NextResponse.json(await answerInvitation(session.user.id, id, action === "accept"));
  } catch (error) {
    if (error instanceof TeamError) return NextResponse.json(teamErrorBody(error), { status: error.status });
    if (error instanceof z.ZodError) return NextResponse.json({ error: "Réponse inconnue", code: "INVALID" }, { status: 400 });
    console.error("[team-invitations/answer]", error);
    return NextResponse.json({ error: "Réponse impossible" }, { status: 500 });
  }
}
