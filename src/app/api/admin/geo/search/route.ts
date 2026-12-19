import { NextResponse } from "next/server";
import { z } from "zod";
import { requirePlatformDeliveryAdmin } from "@/lib/delivery-access";
import { searchPlaces } from "@/lib/geo/place-search";
import { getSession } from "@/lib/session";

const schema = z.object({
  country: z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/),
  q: z.string().trim().min(2).max(80),
});

/** GET — position et province d'une ville à ajouter au référentiel. */
export async function GET(req: Request) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  const access = await requirePlatformDeliveryAdmin(session.user.id);
  if (!access.ok) return NextResponse.json({ error: access.error }, { status: access.status });
  const query = schema.safeParse(Object.fromEntries(new URL(req.url).searchParams));
  if (!query.success) return NextResponse.json({ error: "Pays ou nom de ville invalide" }, { status: 400 });
  try {
    return NextResponse.json({ places: await searchPlaces(query.data.country, query.data.q) });
  } catch (error) {
    console.warn("[admin/geo/search]", error instanceof Error ? error.message : error);
    return NextResponse.json(
      { error: "Recherche indisponible. Réessayez, ou ajoutez la ville avec ses coordonnées." },
      { status: 502 },
    );
  }
}
