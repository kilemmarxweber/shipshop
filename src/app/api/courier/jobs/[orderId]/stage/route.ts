import { NextResponse } from "next/server";
import { z } from "zod";
import {
  DeliveryError,
  applyCourierAction,
} from "@/lib/delivery/service";
import { COURIER_ACTIONS, type CourierAction } from "@/lib/delivery/stages";
import { isUploadUrl } from "@/lib/kyc";
import { getSession } from "@/lib/session";

const schema = z.object({
  action: z.enum(COURIER_ACTIONS as [CourierAction, ...CourierAction[]]),
  note: z.string().max(1000).optional().nullable(),
  proofUrl: z.string().max(500).optional().nullable(),
  incidentType: z.string().max(40).optional().nullable(),
  lat: z.number().min(-90).max(90).optional().nullable(),
  lng: z.number().min(-180).max(180).optional().nullable(),
});

/**
 * Étapes de la course, validées côté serveur :
 * accept → arrive_store → pickup → start → (GPS : proche) → arrive → deliver
 * ou fail → return.
 */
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
    return NextResponse.json({ error: "Action invalide" }, { status: 400 });
  }
  const body = parsed.data;
  if (body.proofUrl && !isUploadUrl(body.proofUrl)) {
    return NextResponse.json({ error: "Preuve : fichier non reconnu" }, { status: 400 });
  }
  const { orderId } = await ctx.params;
  try {
    const result = await applyCourierAction({
      userId: session.user.id,
      orderId,
      action: body.action,
      note: body.note,
      proofUrl: body.proofUrl,
      incidentType: body.incidentType,
      lat: body.lat,
      lng: body.lng,
    });
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    if (error instanceof DeliveryError) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: error.status },
      );
    }
    console.error("[courier stage]", error);
    return NextResponse.json({ error: "Action impossible" }, { status: 500 });
  }
}
