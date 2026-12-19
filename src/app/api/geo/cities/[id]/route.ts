import { NextResponse } from "next/server";
import { z } from "zod";
import { resolveCity } from "@/lib/geo/cities";
import { listCityCatalog, saveGeoTerms } from "@/lib/geo-catalog";
import { getSession } from "@/lib/session";

const saveSchema = z.object({
  commune: z.string().trim().min(2).max(80),
  quartier: z.string().trim().max(80).optional(),
  avenue: z.string().trim().max(80).optional(),
  lat: z.number().finite().optional().nullable(),
  lng: z.number().finite().optional().nullable(),
});

type Ctx = { params: Promise<{ id: string }> };

/** GET — communes, quartiers et avenues connus de la ville. */
export async function GET(_req: Request, ctx: Ctx) {
  const city = await resolveCity({ cityId: (await ctx.params).id });
  if (!city) return NextResponse.json({ error: "Ville inconnue" }, { status: 404 });
  return NextResponse.json(await listCityCatalog(city));
}

/** POST — propose un quartier ou une avenue dans une commune déjà desservie. */
export async function POST(req: Request, ctx: Ctx) {
  if (!(await getSession())) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }
  const city = await resolveCity({ cityId: (await ctx.params).id });
  if (!city) return NextResponse.json({ error: "Ville inconnue" }, { status: 404 });
  const body = saveSchema.safeParse(await req.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: "Données invalides" }, { status: 400 });
  return NextResponse.json(await saveGeoTerms({ ...body.data, cityId: city.id }));
}
