import { NextResponse } from "next/server";
import { prisma, withDbRetry } from "@/lib/prisma";
import { getSession } from "@/lib/session";

/**
 * Favori : garder un article pour plus tard.
 *
 * Séparé du « J'aime » : rien n'est envoyé au vendeur, qui n'en voit que le
 * nombre. POST et DELETE sont idempotents (un double appui ne change rien).
 */
type Ctx = { params: Promise<{ id: string }> };

async function answer(productId: string, favorited: boolean) {
  const favoritesCount = await withDbRetry(() =>
    prisma.productFavorite.count({ where: { productId } }),
  );
  return NextResponse.json({ favorited, favoritesCount });
}

export async function POST(_req: Request, { params }: Ctx) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }
  const { id: productId } = await params;
  const product = await withDbRetry(() =>
    prisma.product.findUnique({ where: { id: productId }, select: { status: true } }),
  );
  if (!product || product.status === "DRAFT" || product.status === "HIDDEN") {
    return NextResponse.json({ error: "Produit introuvable" }, { status: 404 });
  }
  await withDbRetry(() =>
    prisma.productFavorite.createMany({
      data: [{ userId: session.user.id, productId }],
      skipDuplicates: true,
    }),
  );
  return answer(productId, true);
}

export async function DELETE(_req: Request, { params }: Ctx) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }
  const { id: productId } = await params;
  await withDbRetry(() =>
    prisma.productFavorite.deleteMany({
      where: { userId: session.user.id, productId },
    }),
  );
  return answer(productId, false);
}
