import { NextResponse } from "next/server";
import { listMissions } from "@/lib/delivery/mission-admin";
import { missionActor } from "@/lib/delivery/mission-http";
import { jsonError, peopleRoute } from "@/lib/people/http";

/** GET ?companyId= — missions en cours et livreurs disponibles (équipe, ou société). */
export function GET(req: Request) {
  return peopleRoute("read", async (userId) => {
    const actor = await missionActor(userId, new URL(req.url).searchParams.get("companyId"));
    if (!actor.ok) return jsonError(actor.status, actor.error);
    return NextResponse.json(await listMissions({ companyId: actor.companyId }));
  });
}
