import { NextResponse } from "next/server";

import { prisma, withDbRetry } from "@/lib/prisma";
import { creditLine } from "@/lib/sounds/license";

/**
 * Crédit public d'un son (attribution CC BY affichée avec la vidéo) :
 *
 *   GET /api/soundtracks/credit?id=<soundtrackId>
 *
 * `{ credit: null }` pour un son sans licence à créditer (création
 * Kuetu Shop, CC0 sans crédit, import personnel) ou retiré.
 */
export async function GET(req: Request) {
  const id = (new URL(req.url).searchParams.get("id") ?? "").slice(0, 64);
  if (!id) return NextResponse.json({ credit: null }, { status: 400 });
  const row = await withDbRetry(() =>
    prisma.soundtrack.findUnique({
      where: { id },
      select: {
        title: true,
        artist: true,
        license: true,
        licenseUrl: true,
        creditUrl: true,
        creatorUrl: true,
        provider: true,
        isActive: true,
        verification: true,
      },
    }),
  );
  const credit =
    row && row.isActive && row.verification !== "BLOCKED" && row.license
      ? {
          title: row.title,
          artist: row.artist,
          license: row.license,
          licenseLabel: row.license.replace(/^CC-BY-/, "CC BY ").replace(/^CC0-1\.0$/, "CC0"),
          licenseUrl: row.licenseUrl,
          sourceUrl: row.creditUrl,
          creatorUrl: row.creatorUrl,
          provider: row.provider,
          line: creditLine(row) ?? `${row.title} — ${row.artist} · CC0`,
        }
      : null;
  return NextResponse.json(
    { credit },
    { headers: { "Cache-Control": "public, max-age=600, stale-while-revalidate=3600" } },
  );
}
