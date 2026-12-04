import { NextResponse } from "next/server";
import { z } from "zod";
import { DeliveryError, reportIncident } from "@/lib/delivery/service";
import { isUploadUrl } from "@/lib/kyc";
import { getSession } from "@/lib/session";

const schema = z.object({
  type: z.string().min(2).max(40),
  note: z.string().max(1000).optional().nullable(),
  photoUrl: z.string().max(500).optional().nullable(),
});

/** Incident sans arrêter la course (retard, panne réparée, client injoignable…). */
export async function POST(
  req: Request,
  ctx: { params: Promise<{ orderId: string }> },
) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Incident invalide" }, { status: 400 });
  }
  if (parsed.data.photoUrl && !isUploadUrl(parsed.data.photoUrl)) {
    return NextResponse.json({ error: "Photo non reconnue" }, { status: 400 });
  }
  const { orderId } = await ctx.params;
  try {
    const incident = await reportIncident({
      userId: session.user.id,
      orderId,
      type: parsed.data.type,
      note: parsed.data.note,
      photoUrl: parsed.data.photoUrl,
    });
    return NextResponse.json({ incident: { id: incident.id, status: incident.status } });
  } catch (error) {
    if (error instanceof DeliveryError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error("[courier incident]", error);
    return NextResponse.json({ error: "Signalement impossible" }, { status: 500 });
  }
}
