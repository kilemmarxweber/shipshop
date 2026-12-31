import { NextResponse } from "next/server";
import { prisma, withDbRetry } from "@/lib/prisma";
import { getSession } from "@/lib/session";
import { isShopOpen, TYPE_ACTIVE } from "@/lib/shop-open";

export async function POST(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }
  const { id } = await params;
  const product = await withDbRetry(() =>
    prisma.product.findUnique({
      where: { id },
      select: {
        id: true,
        status: true,
        creatorCommissionBps: true,
        shop: { select: { ownerUserId: true, isActive: true, businessType: TYPE_ACTIVE } },
      },
    }),
  );
  if (!product) {
    return NextResponse.json({ error: "Introuvable" }, { status: 404 });
  }
  if (product.creatorCommissionBps <= 0) {
    return NextResponse.json(
      { error: "Produit non ouvert aux créateurs" },
      { status: 400 },
    );
  }
  if (product.status !== "ACTIVE" || !isShopOpen(product.shop)) {
    return NextResponse.json({ error: "Article indisponible" }, { status: 409 });
  }
  if (product.shop.ownerUserId === session.user.id) {
    return NextResponse.json({ error: "Pas de commission sur vos propres articles" }, { status: 409 });
  }
  await withDbRetry(() =>
    prisma.productCreatorShare.upsert({
      where: {
        productId_userId: { productId: id, userId: session.user.id },
      },
      create: { productId: id, userId: session.user.id },
      update: {},
    }),
  );
  return NextResponse.json({ ok: true, via: session.user.id });
}
