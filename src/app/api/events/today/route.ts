import { parseTz } from "@/lib/events/live-rules";
import { todayLives } from "@/lib/events/live.server";
import { enforceApiSecurity } from "@/lib/security";
import { getSession } from "@/lib/session";
import { NextResponse } from "next/server";

/** Directs du jour ou en cours, pour l'alerte de Découvrir. */
export async function GET(req: Request) {
  const session = await getSession();
  const blocked = await enforceApiSecurity({ request: req, bucket: "events", session });
  if (blocked) return blocked;
  const events = await todayLives(parseTz(new URL(req.url).searchParams.get("tz")));
  return NextResponse.json({ events });
}
