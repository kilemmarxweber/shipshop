import { broadcastStatus, runBroadcastAction } from "@/lib/events/studio.server";
import { findLiveEvent, isEventStaff } from "@/lib/events/live.server";
import { ticketHttp } from "@/lib/tickets/auth";
import { getSession } from "@/lib/session";
import { NextResponse } from "next/server";
import { z } from "zod";

type Ctx = { params: Promise<{ id: string }> };

const schema = z.object({ action: z.enum(["announce", "cancel", "prepare", "end"]) });

/** Réservé à l'organisateur de l'événement et à l'équipe. */
async function staffEvent(ctx: Ctx) {
  const session = await getSession();
  if (!session) return { error: NextResponse.json({ error: "Non authentifié" }, { status: 401 }) };
  const event = await findLiveEvent((await ctx.params).id);
  if (!event) return { error: NextResponse.json({ error: "Introuvable" }, { status: 404 }) };
  if (!(await isEventStaff(session.user.id, event))) {
    return { error: NextResponse.json({ error: "Réservé à l’organisateur" }, { status: 403 }) };
  }
  return { event };
}

/** Adresse et clé de la caméra, état du direct. */
export async function GET(_req: Request, ctx: Ctx) {
  const auth = await staffEvent(ctx);
  if (auth.error) return auth.error;
  try {
    return NextResponse.json(await broadcastStatus(auth.event));
  } catch (error) {
    return ticketHttp(error);
  }
}

export async function POST(req: Request, ctx: Ctx) {
  const auth = await staffEvent(ctx);
  if (auth.error) return auth.error;
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Action inconnue" }, { status: 400 });
  try {
    return NextResponse.json(await runBroadcastAction(auth.event, parsed.data.action));
  } catch (error) {
    return ticketHttp(error);
  }
}
