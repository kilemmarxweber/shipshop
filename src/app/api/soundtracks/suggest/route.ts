import { NextResponse } from "next/server";

import { getSession } from "@/lib/session";
import { DEFAULT_INTENT, guessGenre, intentForCategory } from "@/lib/sounds/genres";
import { legacyHit, listLibrary } from "@/lib/sounds/library.server";
import { rankSounds } from "@/lib/sounds/pick";

/**
 * Sons proposés pour une ambiance (catégorie ou mots-clés de la photo),
 * choisis dans la bibliothèque : réponse immédiate, plus de recherche en
 * ligne. `tracks` : les mêmes sons dans l'ancien format, pour les
 * anciennes versions de l'app.
 */
export async function GET(req: Request) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }
  const url = new URL(req.url);
  const q = url.searchParams.get("q")?.trim() ?? "";
  const category = url.searchParams.get("category")?.trim() ?? "";
  const intent = category ? intentForCategory(category) : (() => {
    const genre = guessGenre(q);
    return genre ? { ...DEFAULT_INTENT, genres: [genre, ...DEFAULT_INTENT.genres] } : DEFAULT_INTENT;
  })();
  try {
    const { tracks } = await listLibrary();
    const ranked = rankSounds(
      tracks.map((track) => ({ ...track, key: track.id })),
      { intent },
    );
    const library = ranked.slice(0, 12);
    return NextResponse.json({ tracks: library.map(legacyHit), library });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Proposition impossible";
    return NextResponse.json({ error: message, tracks: [], library: [] }, { status: 502 });
  }
}
