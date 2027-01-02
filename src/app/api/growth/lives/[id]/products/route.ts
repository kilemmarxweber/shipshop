import { listLiveCatalogProducts } from "@/lib/growth/live-catalog";
import { readShowcaseIds } from "@/lib/growth/live-overlays";
import { resolveLiveShop } from "@/lib/growth/live-shop";
import { prisma, withDbRetry } from "@/lib/prisma";
import { NextResponse } from "next/server";

/** Catalogue du live — host et viewers : seuls les produits de la boutique. */
export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const live = await withDbRetry(() =>
    prisma.creatorLive.findUnique({
      where: { id },
      select: { userId: true, status: true, productId: true, overlays: true },
    }),
  );
  if (!live) {
    return NextResponse.json({ error: "Live introuvable" }, { status: 404 });
  }
  if (live.status === "ENDED") {
    return NextResponse.json({ error: "Live terminé" }, { status: 400 });
  }

  const q = new URL(req.url).searchParams.get("q")?.trim() ?? "";
  const category = new URL(req.url).searchParams.get("category")?.trim() ?? "";
  const shop = await resolveLiveShop(live);
  const showcaseIds = readShowcaseIds(live.overlays);
  const data = await listLiveCatalogProducts(shop?.id, { q, category, first: showcaseIds });
  return NextResponse.json({ ...data, shop, showcaseIds });
}
