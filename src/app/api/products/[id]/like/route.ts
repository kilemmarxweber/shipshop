import { NextResponse } from "next/server";
import { createAppNotice } from "@/lib/app-notice";
import { prisma, withDbRetry } from "@/lib/prisma";
import { getSession } from "@/lib/session";
import { recordUserActivity } from "@/lib/growth/activity";

export async function POST(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }

  const { id: productId } = await params;
  const product = await withDbRetry(() =>
    prisma.product.findUnique({
      where: { id: productId },
      select: { id: true, title: true, shop: { select: { ownerUserId: true } } },
    }),
  );
  if (!product) {
    return NextResponse.json({ error: "Produit introuvable" }, { status: 404 });
  }

  const existing = await withDbRetry(() =>
    prisma.productLike.findUnique({
      where: {
        userId_productId: { userId: session.user.id, productId },
      },
    }),
  );

  let notified = false;
  if (!existing) {
    await withDbRetry(() =>
      prisma.productLike.create({
        data: { userId: session.user.id, productId },
      }),
    );
    // Centre d'activité, sans push ni message ; une seule fois par personne et
    // par article, même après « je n'aime plus ».
    const ownerId = product.shop.ownerUserId;
    if (ownerId && ownerId !== session.user.id) {
      try {
        await createAppNotice({
          userId: ownerId,
          title: "Nouveau like",
          body: `${session.user.name ?? "Un client"} a aimé « ${product.title} ».`,
          href: `/product/${product.id}`,
          category: "shops",
          eventType: "PRODUCT_LIKE",
          dedupeKey: `like:${product.id}:${session.user.id}`,
          push: false,
        });
        notified = true;
      } catch (error) {
        console.error("[like notice]", error);
      }
    }
    void recordUserActivity(session.user.id, "like");
  }

  const likesCount = await withDbRetry(() =>
    prisma.productLike.count({ where: { productId } }),
  );

  return NextResponse.json({ liked: true, likesCount, notified });
}

export async function DELETE(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }

  const { id: productId } = await params;

  await withDbRetry(() =>
    prisma.productLike.deleteMany({
      where: { userId: session.user.id, productId },
    }),
  );

  const likesCount = await withDbRetry(() =>
    prisma.productLike.count({ where: { productId } }),
  );

  return NextResponse.json({ liked: false, likesCount });
}
