import { searchEvents } from "@/lib/events/live.server";
import { enforceApiSecurity } from "@/lib/security";
import { getSession } from "@/lib/session";
import { NextResponse } from "next/server";

/** Recherche de Découvrir : événements à venir, et ceux que le compte a payés, même passés. */
export async function GET(req: Request) {
  const session = await getSession();
  const blocked = await enforceApiSecurity({ request: req, bucket: "events", session });
  if (blocked) return blocked;
  const q = (new URL(req.url).searchParams.get("q") ?? "").trim().slice(0, 80);
  if (q.length < 2) return NextResponse.json({ events: [] });
  return NextResponse.json({ events: await searchEvents(session?.user.id ?? null, q) });
}
