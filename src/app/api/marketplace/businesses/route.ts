/**
 * Annuaire des Business (marketplace) : public, sans compte.
 *
 * GET ?entry=&type=&sector=&category=&city=&commune=&quartier=&q=
 *     &lat=&lng=&radiusKm=&minPrice=&maxPrice=&open=1&delivery=1
 *     &sort=near|popular|recent&page=&limit=&facets=1
 * → { businesses, total, nextPage, truncated, facets? }
 */
import { NextResponse } from "next/server";
import { parseDirectoryQuery } from "@/lib/marketplace/directory";
import { directoryFacets, searchBusinesses } from "@/lib/marketplace/directory.server";
import { enforceApiSecurity } from "@/lib/security/guard";
import { getSession } from "@/lib/session";

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const parsed = parseDirectoryQuery(searchParams);
  if (!parsed.success) {
    return NextResponse.json({ error: "Filtres invalides", code: "INVALID_FILTERS" }, { status: 400 });
  }
  const query = parsed.data;
  const session = await getSession().catch(() => null);
  const blocked = await enforceApiSecurity({
    request: req,
    bucket: "catalog",
    session,
    isSearch: Boolean(query.q),
    hasCursor: query.page > 0,
  });
  if (blocked) return blocked;
  try {
    const [page, facets] = await Promise.all([
      searchBusinesses(query),
      query.facets ? directoryFacets(query) : Promise.resolve(undefined),
    ]);
    return NextResponse.json(
      { ...page, ...(facets ? { facets } : {}) },
      // « Ouvert maintenant » change avec l'heure : cache court.
      { headers: { "Cache-Control": "public, max-age=30, stale-while-revalidate=60" } },
    );
  } catch (error) {
    console.error("[marketplace/businesses]", error);
    return NextResponse.json({ error: "Annuaire indisponible", businesses: [], total: 0, nextPage: null }, { status: 500 });
  }
}
