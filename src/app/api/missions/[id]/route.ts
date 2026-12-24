import { NextResponse } from "next/server";
import { z } from "zod";
import { runMissionAction } from "@/lib/delivery/mission-admin";
import { missionActor } from "@/lib/delivery/mission-http";
import { DeliveryError } from "@/lib/delivery/service";
import { jsonError, peopleRoute } from "@/lib/people/http";

const id = z.string().min(1).max(80);
/** Toute réaffectation manuelle dit pourquoi ; gardé dans l'historique. */
const reason = z.string().trim().min(3).max(300);
const schema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("assign"), courierId: id, reason }),
  z.object({ action: z.literal("split"), courierId: id, shopId: id, reason }),
  z.object({ action: z.literal("merge"), intoId: id }),
  z.object({ action: z.literal("cancel") }),
]);

/** Affectation manuelle, séparation, regroupement, annulation d'une collecte. */
export function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  return peopleRoute("write", async (userId) => {
    const actor = await missionActor(userId, new URL(req.url).searchParams.get("companyId"));
    if (!actor.ok) return jsonError(actor.status, actor.error);
    const body = schema.safeParse(await req.json().catch(() => null));
    if (!body.success) {
      const noReason = body.error.issues.some((issue) => issue.path[0] === "reason");
      return jsonError(400, noReason ? "Indiquez le motif du changement" : "Action invalide");
    }
    try {
      const result = await runMissionAction((await ctx.params).id, body.data, { userId, companyId: actor.companyId });
      return NextResponse.json({ ok: true, ...result });
    } catch (error) {
      if (error instanceof DeliveryError) return jsonError(error.status, error.message);
      throw error;
    }
  });
}
