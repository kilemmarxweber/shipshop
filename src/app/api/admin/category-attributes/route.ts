import { NextResponse } from "next/server";
import { assertChipShopOwner } from "@/lib/kyc";
import { listAdminSchemas } from "@/lib/product-attributes/attributes.server";
import { getSession } from "@/lib/session";

/** Attributs en cours de chaque catégorie, avec le nombre d'articles. */
export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  const { isOwner } = await assertChipShopOwner(session.user.id);
  if (!isOwner) {
    return NextResponse.json({ error: "Réservé à l'owner ou à un admin Kuetu Shop" }, { status: 403 });
  }
  try {
    return NextResponse.json({ categories: await listAdminSchemas() });
  } catch (error) {
    console.error("[admin/category-attributes]", error);
    return NextResponse.json({ error: "Attributs indisponibles" }, { status: 500 });
  }
}
