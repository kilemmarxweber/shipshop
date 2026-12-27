import { connection, NextResponse } from "next/server";

import { LEGAL_SLUGS } from "@/lib/legal/content";
import { currentLegalDoc } from "@/lib/legal/current";

/**
 * Liste publique des documents légaux et d'aide (sans leur texte).
 * L'app lit /api/legal/:slug pour afficher la dernière version.
 */
export async function GET() {
  await connection();
  const docs = await Promise.all(
    LEGAL_SLUGS.map(async (slug) => {
      const { title, label, version, updatedAt } = await currentLegalDoc(slug);
      return { slug, title, label, version, updatedAt };
    }),
  );
  return NextResponse.json(
    { docs },
    { headers: { "Cache-Control": "public, max-age=60" } },
  );
}
