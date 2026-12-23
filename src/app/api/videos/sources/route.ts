import { NextResponse } from "next/server";
import { VIDEO_SOURCES_MAX_URLS, videoSourcesFor } from "@/lib/video/sources.server";

/**
 * Versions 480p / 720p des vidéos d'un écran, en une seule requête.
 * Corps : { urls: string[] } (URL d'origine, 100 au plus).
 * Réponse : { sources: { [url]: {...} } } — vide tant que VIDEO_PIPELINE ≠ on ;
 * une URL absente de la réponse se lit comme avant.
 */
export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as { urls?: unknown } | null;
  const urls = Array.isArray(body?.urls) ? body.urls : null;
  if (
    !urls ||
    urls.length > VIDEO_SOURCES_MAX_URLS ||
    urls.some((u) => typeof u !== "string" || u.length > 500)
  ) {
    return NextResponse.json(
      { error: `Liste d'URL invalide (${VIDEO_SOURCES_MAX_URLS} au plus).` },
      { status: 400 },
    );
  }
  const sources = await videoSourcesFor([...new Set(urls as string[])]);
  return NextResponse.json({ sources }, { headers: { "Cache-Control": "no-store" } });
}
