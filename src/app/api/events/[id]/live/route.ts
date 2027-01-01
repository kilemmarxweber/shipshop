import { findLiveEvent, isEventStaff, joinLive, liveInfo } from "@/lib/events/live.server";
import { liveRoom } from "@/lib/events/live-room.server";
import { enforceApiSecurity } from "@/lib/security";
import { getSession } from "@/lib/session";
import { NextResponse } from "next/server";

type Ctx = { params: Promise<{ id: string }> };

const missing = () => NextResponse.json({ error: "Introuvable" }, { status: 404 });

/** Événement visible par ce compte : un brouillon n'existe que pour l'équipe. */
async function visibleEvent(id: string, userId: string | null) {
  const event = await findLiveEvent(id);
  if (!event) return null;
  if (event.status === "DRAFT" && !(userId && (await isEventStaff(userId, event)))) return null;
  return event;
}

/** État du direct et droits du compte. N'entame pas les minutes gratuites. */
export async function GET(req: Request, ctx: Ctx) {
  const session = await getSession();
  const blocked = await enforceApiSecurity({ request: req, bucket: "events", session });
  if (blocked) return blocked;
  const { id } = await ctx.params;
  const event = await visibleEvent(id, session?.user.id ?? null);
  if (!event) return missing();
  return NextResponse.json(await liveInfo(event, session?.user.id ?? null));
}

/** Entrer dans le direct ou y rester : un compte est demandé. */
export async function POST(req: Request, ctx: Ctx) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Connecte-toi pour regarder le direct" }, { status: 401 });
  }
  const blocked = await enforceApiSecurity({ request: req, bucket: "events", session });
  if (blocked) return blocked;
  const { id } = await ctx.params;
  const event = await visibleEvent(id, session.user.id);
  if (!event || !event.liveEnabled) return missing();
  if (!liveRoom().configured()) {
    return NextResponse.json({ error: "Le direct n’est pas disponible sur ce serveur" }, { status: 503 });
  }
  const result = await joinLive(event, { id: session.user.id, name: session.user.name });
  return NextResponse.json(result.body, { status: result.status });
}
