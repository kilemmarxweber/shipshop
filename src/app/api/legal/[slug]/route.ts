import { NextResponse } from "next/server";

import { LEGAL_DOCS, isLegalSlug } from "@/lib/legal/content";

/** Un document légal ou d'aide complet, public (même forme que dans l'app). */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ slug: string }> },
) {
  const { slug } = await params;
  if (!isLegalSlug(slug)) {
    return NextResponse.json(
      { error: "Document introuvable", code: "LEGAL_NOT_FOUND" },
      { status: 404 },
    );
  }
  return NextResponse.json(LEGAL_DOCS[slug], {
    headers: { "Cache-Control": "public, max-age=300, s-maxage=3600" },
  });
}
