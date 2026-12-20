import { NextResponse } from "next/server";
import { z } from "zod";
import { requirePlatformDeliveryAdmin } from "@/lib/delivery-access";
import { MAX_SIDE_CM, MAX_WEIGHT_GRAMS } from "@/lib/product-measures";
import { getSession } from "@/lib/session";
import { estimateTransport } from "@/lib/transport/service";

const side = z.coerce.number().int().min(1).max(MAX_SIDE_CM).optional();
const query = z.object({
  from: z.string().min(1),
  to: z.string().min(1),
  grams: z.coerce.number().int().min(1).max(MAX_WEIGHT_GRAMS).optional(),
  lengthCm: side,
  widthCm: side,
  heightCm: side,
});

/** GET ?from=&to=&grams= — vérifie ce que donnerait un envoi, sans rien enregistrer. */
export async function GET(req: Request) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  const access = await requirePlatformDeliveryAdmin(session.user.id);
  if (!access.ok) return NextResponse.json({ error: access.error }, { status: access.status });

  const parsed = query.safeParse(Object.fromEntries(new URL(req.url).searchParams));
  if (!parsed.success) return NextResponse.json({ error: "Villes ou poids invalides" }, { status: 400 });
  const { from, to, grams, ...sides } = parsed.data;
  const estimate = await estimateTransport({
    fromCityId: from,
    toCityId: to,
    parcels: grams ? [{ weightGrams: grams, ...sides }] : null,
  });
  return estimate
    ? NextResponse.json({ estimate })
    : NextResponse.json({ error: "Ville inconnue ou désactivée" }, { status: 404 });
}
