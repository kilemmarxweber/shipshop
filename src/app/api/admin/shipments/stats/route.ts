import { NextResponse } from "next/server";
import { requirePlatformDeliveryAdmin } from "@/lib/delivery-access";
import { getSession } from "@/lib/session";
import { loadShipmentStats, STATS_PERIODS } from "@/lib/shipments/stats";

/** GET ?days=30 — statistiques des expéditions, pour l'équipe Kwetu Shop. */
export async function GET(req: Request) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  const access = await requirePlatformDeliveryAdmin(session.user.id);
  if (!access.ok) return NextResponse.json({ error: access.error }, { status: access.status });
  const asked = Number(new URL(req.url).searchParams.get("days"));
  const period = (STATS_PERIODS as readonly number[]).includes(asked) ? asked : 30;
  return NextResponse.json(await loadShipmentStats(period), {
    headers: { "Cache-Control": "private, no-store" },
  });
}
