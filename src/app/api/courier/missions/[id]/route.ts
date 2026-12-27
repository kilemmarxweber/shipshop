import { NextResponse } from "next/server";
import { z } from "zod";
import { acceptMission, refuseMission } from "@/lib/delivery/mission-actions";
import { cedeMission } from "@/lib/delivery/cession";
import { courierForUser, DeliveryError } from "@/lib/delivery/service";
import { getSession } from "@/lib/session";
import { enterRunCode } from "@/lib/shipments/issue-run";

const schema = z.discriminatedUnion("action", [
  z.object({ action: z.enum(["accept", "refuse", "cede"]) }),
  /** Course après un signalement : code montré par celui qui remet, puis par celui qui reçoit. */
  z.object({ action: z.literal("code"), code: z.string().min(1).max(20) }),
]);

/** Le livreur accepte, refuse ou cède sa mission, toutes boutiques comprises. */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  const body = schema.safeParse(await req.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: "Action invalide" }, { status: 400 });
  const { id } = await ctx.params;
  try {
    if (body.data.action === "code") {
      const courier = await courierForUser(session.user.id);
      return NextResponse.json({ ok: true, step: await enterRunCode(courier, session.user.id, id, body.data.code) });
    }
    if (body.data.action === "accept") {
      await acceptMission(session.user.id, id);
      return NextResponse.json({ ok: true });
    }
    if (body.data.action === "cede") {
      return NextResponse.json({ ok: true, ...(await cedeMission(session.user.id, id)) });
    }
    return NextResponse.json({ ok: true, ...(await refuseMission(session.user.id, id)) });
  } catch (error) {
    if (error instanceof DeliveryError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error("[courier mission]", error);
    return NextResponse.json({ error: "Action impossible" }, { status: 500 });
  }
}
