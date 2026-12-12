import { NextResponse } from "next/server";

import { LEGAL_DOCS, LEGAL_SLUGS } from "@/lib/legal/content";

/**
 * Liste publique des documents légaux et d'aide (sans leur texte).
 * L'app lit /api/legal/:slug pour afficher la dernière version.
 */
export function GET() {
  const docs = LEGAL_SLUGS.map((slug) => {
    const { title, label, version, updatedAt } = LEGAL_DOCS[slug];
    return { slug, title, label, version, updatedAt };
  });
  return NextResponse.json(
    { docs },
    { headers: { "Cache-Control": "public, max-age=300, s-maxage=3600" } },
  );
}
