import { NextResponse } from "next/server";

import { listLibrary } from "@/lib/sounds/library.server";

/**
 * Bibliothèque de sons complète (créations Kwetu Shop + sons libres vérifiés).
 * L'app la garde en cache et ne la relit que si la version change.
 */
export async function GET(req: Request) {
  try {
    const { version, tracks } = await listLibrary();
    const etag = `"lib-${version}"`;
    if (req.headers.get("if-none-match") === etag) {
      return new NextResponse(null, { status: 304, headers: { ETag: etag } });
    }
    return NextResponse.json(
      { version, tracks },
      {
        headers: {
          ETag: etag,
          "Cache-Control": "public, max-age=300, stale-while-revalidate=3600",
        },
      },
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : "Bibliothèque indisponible";
    return NextResponse.json({ error: message, tracks: [] }, { status: 503 });
  }
}
