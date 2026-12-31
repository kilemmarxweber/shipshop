import { randomUUID } from "crypto";
import { NextResponse } from "next/server";

import {
  isPhotoFilterId,
  parseIntensity,
  PHOTO_FILTERS,
  renderPhotoFilter,
} from "@/lib/photo-filters.server";
import { takeRateLimit } from "@/lib/rate-limit";
import { getSession } from "@/lib/session";
import {
  findUploadedFilePath,
  relativeUploadPathFromUrl,
  writeUploadBuffer,
} from "@/lib/upload-file.server";

const VIDEO_EXT = /\.(mp4|webm|mov|m4v|mkv|avi|3gp)$/i;
const PREVIEW_MAX = 720;
const FINAL_MAX = 2048;

/** Photo envoyée sur Kuetu Shop (jamais une URL externe ni une vidéo). */
async function sourcePath(url: string | null) {
  const relative = relativeUploadPathFromUrl(url);
  if (!relative || VIDEO_EXT.test(relative)) return null;
  return findUploadedFilePath(relative);
}

function clientIp(req: Request) {
  return (
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    req.headers.get("x-real-ip") ||
    "local"
  );
}

/** Liste des filtres (libellés pour l'app). */
function filterList() {
  return PHOTO_FILTERS.map(({ id, label, hint }) => ({ id, label, hint }));
}

/**
 * GET ?url=&filter=&intensity=&w= → aperçu JPEG du filtre sur la photo.
 * GET sans url → liste des filtres.
 */
export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const url = searchParams.get("url");
  if (!url) return NextResponse.json({ filters: filterList() });

  const filter = searchParams.get("filter");
  if (!isPhotoFilterId(filter)) {
    return NextResponse.json({ error: "Filtre inconnu" }, { status: 400 });
  }
  if (!takeRateLimit(`photo-filter-preview:${clientIp(req)}`, 400, 10 * 60_000)) {
    return NextResponse.json({ error: "Trop de demandes" }, { status: 429 });
  }
  const file = await sourcePath(url);
  if (!file) {
    return NextResponse.json({ error: "Photo introuvable" }, { status: 404 });
  }
  const width = Math.min(
    PREVIEW_MAX,
    Math.max(96, Number.parseInt(searchParams.get("w") ?? "360", 10) || 360),
  );
  try {
    const jpeg = await renderPhotoFilter(
      file,
      filter,
      parseIntensity(searchParams.get("intensity")),
      width,
      74,
    );
    return new NextResponse(new Uint8Array(jpeg), {
      headers: {
        "Content-Type": "image/jpeg",
        // Même photo + même filtre = même image : cache navigateur.
        "Cache-Control": "public, max-age=86400, immutable",
      },
    });
  } catch (error) {
    console.error("[media/filter] preview", error);
    return NextResponse.json({ error: "Aperçu impossible" }, { status: 400 });
  }
}

/** POST { url, filter, intensity } → nouvelle photo filtrée { url }. */
export async function POST(req: Request) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }
  if (!takeRateLimit(`photo-filter:${session.user.id}`, 80, 60 * 60_000)) {
    return NextResponse.json(
      { error: "Trop de filtres appliqués — réessaie plus tard" },
      { status: 429 },
    );
  }
  let body: { url?: unknown; filter?: unknown; intensity?: unknown };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "Requête invalide" }, { status: 400 });
  }
  if (!isPhotoFilterId(body.filter) || body.filter === "original") {
    return NextResponse.json({ error: "Filtre inconnu" }, { status: 400 });
  }
  const file = await sourcePath(typeof body.url === "string" ? body.url : null);
  if (!file) {
    return NextResponse.json({ error: "Photo introuvable" }, { status: 404 });
  }
  try {
    const jpeg = await renderPhotoFilter(
      file,
      body.filter,
      parseIntensity(body.intensity),
      FINAL_MAX,
      88,
    );
    const stored = await writeUploadBuffer(`filtre-${randomUUID()}.jpg`, jpeg);
    return NextResponse.json({ url: stored.url });
  } catch (error) {
    console.error("[media/filter] apply", error);
    return NextResponse.json(
      { error: "Filtre impossible sur cette photo" },
      { status: 400 },
    );
  }
}
