import { NextResponse } from "next/server";
import { z } from "zod";
import {
  DeliveryError,
  ingestCourierLocations,
} from "@/lib/delivery/service";
import { getSession } from "@/lib/session";

const point = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  accuracy: z.number().min(0).max(100_000).optional().nullable(),
  speed: z.number().min(-1).max(500).optional().nullable(),
  heading: z.number().min(-1).max(360).optional().nullable(),
  /** ms depuis epoch (horodatage de l'appareil) */
  timestamp: z.number().int().positive().optional(),
  mocked: z.boolean().optional().nullable(),
});

/** Ancien format `{ lat, lng }` accepté, nouveau format `{ points: [...] }` (lot hors ligne). */
const schema = z.union([
  z.object({ points: z.array(point).min(1).max(50) }),
  point,
]);

/**
 * Position GPS du livreur. Seul le compte du livreur peut l'envoyer.
 * Le serveur valide chaque point (précision, vitesse, horodatage, falsification),
 * recalcule l'ETA, et déclenche une seule alerte par seuil de proximité.
 * Réponse `tracking: false` = aucune course active : l'app arrête le suivi.
 */
export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Position invalide" }, { status: 400 });
  }
  const raw = "points" in parsed.data ? parsed.data.points : [parsed.data];
  const now = Date.now();
  const points = raw.map((p) => ({
    lat: p.lat,
    lng: p.lng,
    accuracyM: p.accuracy ?? null,
    speedMps: p.speed != null && p.speed >= 0 ? p.speed : null,
    heading: p.heading != null && p.heading >= 0 ? p.heading : null,
    recordedAt: p.timestamp ?? now,
    mocked: p.mocked ?? null,
  }));

  try {
    const { id } = await params;
    const result = await ingestCourierLocations({
      userId: session.user.id,
      courierId: id,
      points,
    });
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    if (error instanceof DeliveryError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error("[courier location]", error);
    return NextResponse.json({ error: "MAJ position impossible" }, { status: 500 });
  }
}
