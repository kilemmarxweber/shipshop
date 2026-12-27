import { NextResponse } from "next/server";

import { isLegalSlug } from "@/lib/legal/content";
import { currentLegalDoc } from "@/lib/legal/current";

/**
 * Un document légal ou d'aide complet, public (même forme que dans l'app), avec
 * les taux du moment : réponse gardée une minute au plus.
 */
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
  return NextResponse.json(await currentLegalDoc(slug), {
    headers: { "Cache-Control": "public, max-age=60" },
  });
}
