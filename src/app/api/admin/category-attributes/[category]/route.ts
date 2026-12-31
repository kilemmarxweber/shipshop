import { NextResponse } from "next/server";
import { assertChipShopOwner } from "@/lib/kyc";
import { saveCategorySchema, SchemaSaveError } from "@/lib/product-attributes/attributes.server";
import { getSession } from "@/lib/session";

function categoryParam(raw: string) {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

/** Nouvelle version des attributs, tailles et couleurs d'une catégorie. */
export async function PUT(req: Request, ctx: { params: Promise<{ category: string }> }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  const { isOwner } = await assertChipShopOwner(session.user.id);
  if (!isOwner) {
    return NextResponse.json({ error: "Réservé à l'owner ou à un admin Kwetu Shop" }, { status: 403 });
  }
  try {
    const { category } = await ctx.params;
    const body: unknown = await req.json().catch(() => null);
    return NextResponse.json(await saveCategorySchema(categoryParam(category), body, session.user.id));
  } catch (cause) {
    if (cause instanceof SchemaSaveError) {
      return NextResponse.json({ error: cause.message, code: cause.code }, { status: cause.status });
    }
    console.error("[admin/category-attributes]", cause);
    return NextResponse.json({ error: "Enregistrement impossible" }, { status: 500 });
  }
}
