import { NextResponse } from "next/server";

import { getSession } from "@/lib/session";
import { searchMusic } from "@/lib/sounds/music-search.server";
import { MUSIC_CATEGORIES, OpenverseBusyError } from "@/lib/sounds/openverse.server";

/**
 * Section « Musique » de l'éditeur vidéo : recherche Openverse réelle.
 *
 *   GET /api/soundtracks/openverse?q=<texte>&mode=title|artist&category=<id>&page=<n>
 *
 * Rend `{ items, hasMore, page, categories }`. Chaque son indique s'il est
 * intégrable (licence relue chez l'hébergeur) ou seulement en préécoute,
 * avec la raison. Aucun son n'est inventé : liste vide si rien n'est trouvé.
 */
export async function GET(req: Request) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }
  const url = new URL(req.url);
  const text = (url.searchParams.get("q") ?? url.searchParams.get("title") ?? "").slice(0, 100);
  const artist = (url.searchParams.get("artist") ?? "").slice(0, 100);
  const mode = artist || url.searchParams.get("mode") === "artist" ? "artist" : "title";
  const category = url.searchParams.get("category") ?? url.searchParams.get("genre");
  const page = Math.max(1, Math.min(20, Number(url.searchParams.get("page")) || 1));
  const categories = MUSIC_CATEGORIES.map(({ id, label }) => ({ id, label }));
  if (category && !MUSIC_CATEGORIES.some((c) => c.id === category)) {
    return NextResponse.json({ error: "Catégorie inconnue" }, { status: 400 });
  }
  try {
    const result = await searchMusic({ text: artist || text, mode, category, page });
    return NextResponse.json(
      { ...result, page, categories },
      { headers: { "Cache-Control": "private, max-age=300" } },
    );
  } catch (error) {
    if (error instanceof OpenverseBusyError) {
      return NextResponse.json(
        {
          error: error.message,
          busy: true,
          retryAfterSec: error.retryAfterSec,
          items: [],
          hasMore: false,
          page,
          categories,
        },
        { status: 503, headers: { "Retry-After": String(error.retryAfterSec) } },
      );
    }
    console.error("[soundtracks/openverse]", error);
    return NextResponse.json(
      { error: "Recherche de musique indisponible pour l'instant", items: [], hasMore: false, page, categories },
      { status: 502 },
    );
  }
}
