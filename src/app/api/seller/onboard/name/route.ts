import { NextResponse } from "next/server";
import { getSession } from "@/lib/session";
import { assertUniqueShopName } from "@/lib/shop-name";
import { slugify } from "@/lib/utils";

/**
 * Nom libre ? Vérifié pendant la saisie de « Devenir Business ». Le nom reste
 * contrôlé à la création : deux personnes peuvent viser le même en même temps.
 */
export async function GET(req: Request) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }
  const url = new URL(req.url);
  const name = (url.searchParams.get("name") ?? "").trim().slice(0, 80);
  const excludeShopId = url.searchParams.get("shopId") || undefined;
  if (name.length < 2) {
    return NextResponse.json({ available: false, message: "Au moins 2 lettres" });
  }
  try {
    await assertUniqueShopName(name, excludeShopId);
    return NextResponse.json({ available: true, slug: slugify(name) });
  } catch (error) {
    return NextResponse.json({
      available: false,
      message: error instanceof Error ? error.message : "Nom déjà pris",
    });
  }
}
