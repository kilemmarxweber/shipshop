import { NextResponse } from "next/server";
import { z } from "zod";
import { answerOffer } from "@/lib/delivery/cession";
import { DeliveryError } from "@/lib/delivery/service";
import { getSession } from "@/lib/session";

const schema = z.object({ action: z.enum(["accept", "decline"]) });

/** Le livreur sollicité prend la course cédée, ou la laisse. */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  const body = schema.safeParse(await req.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: "Action invalide" }, { status: 400 });
  const { id } = await ctx.params;
  try {
    return NextResponse.json({ ok: true, ...(await answerOffer(session.user.id, id, body.data.action === "accept")) });
  } catch (error) {
    if (error instanceof DeliveryError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error("[courier offer]", error);
    return NextResponse.json({ error: "Action impossible" }, { status: 500 });
  }
}
