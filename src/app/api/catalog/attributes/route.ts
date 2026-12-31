import { NextResponse } from "next/server";
import { listCurrentSchemas } from "@/lib/product-attributes/attributes.server";

/** Attributs, tailles et couleurs proposés selon la catégorie d'un article. Public. */
export async function GET() {
  try {
    const schemas = await listCurrentSchemas();
    return NextResponse.json(
      { schemas },
      // Une modification dans l'admin se voit en une minute au plus.
      { headers: { "Cache-Control": "public, max-age=60, s-maxage=60" } },
    );
  } catch (error) {
    console.error("[catalog/attributes]", error);
    return NextResponse.json({ error: "Attributs indisponibles" }, { status: 500 });
  }
}
