import { myLives } from "@/lib/events/live.server";
import { getSession } from "@/lib/session";
import { NextResponse } from "next/server";

/** Directs payés (billet ou forfait) : à venir, en cours et rediffusions. */
export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  return NextResponse.json(await myLives(session.user.id));
}
