import { revalidatePath } from "next/cache";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getAppConfig } from "@/lib/content-source";
import { assertCanManageShop } from "@/lib/shop-access";
import { prisma, withDbRetry } from "@/lib/prisma";
import { loadFavoriteInfo } from "@/lib/product-favorites";
import { pickMeasures } from "@/lib/product-measures";
import { measuresShape } from "@/lib/product-measures.server";
import { getSession } from "@/lib/session";
import { APP_CURRENCIES } from "@/lib/money";
import { normalizeMotions, SOUNDTRACK_START_MAX_MS } from "@/lib/montage";
import { SOLD_ORDER_STATUS_FILTER } from "@/lib/sold-orders";
import { SHOP_HOURS_SELECT } from "@/lib/shop-hours";
import { isAllowedProductMediaUrl } from "@/lib/upload-file.server";
import { endProductPromo } from "@/lib/shiprewards/grant";

const updateSchema = z.object({
  title: z.string().min(2).max(120).optional(),
  description: z.string().max(2000).optional().nullable(),
  priceCents: z.number().int().min(100).optional(),
  currency: z.enum(APP_CURRENCIES).optional(),
  quantity: z.number().int().min(0).max(100_000).optional(),
  category: z.string().min(1).optional(),
  images: z.array(z.string().min(1)).max(12).optional(),
  colors: z.array(z.string().min(1).max(40)).max(12).optional(),
  sizes: z.array(z.string().min(1).max(20)).max(20).optional(),
  ...measuresShape,
  location: z.string().max(200).optional().nullable(),
  soundtrackId: z.string().min(1).optional().nullable(),
  soundtrackStartMs: z.number().int().min(0).max(SOUNDTRACK_START_MAX_MS).optional(),
  imageMotions: z.array(z.string().max(24)).max(12).optional(),
  status: z.enum(["DRAFT", "ACTIVE", "SOLD", "HIDDEN"]).optional(),
  creatorCommissionBps: z.number().int().min(0).max(5000).optional(),
});


async function assertCanEdit(userId: string, shopId: string) {
  const access = await assertCanManageShop(userId, shopId);
  return access.ok ? access.shop : null;
}

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params;
    const session = await getSession();

    const product = await withDbRetry(() =>
      prisma.product.findUnique({
        where: { id },
        include: {
          _count: { select: { orders: true, comments: true } },
          soundtrack: {
            select: {
              id: true,
              title: true,
              audioUrl: true,
              durationMs: true,
            },
          },
        },
      }),
    );

    if (!product) {
      return NextResponse.json({ error: "Produit introuvable" }, { status: 404 });
    }

    const shop = await withDbRetry(() =>
      prisma.shop.findUnique({
        where: { id: product.shopId },
        select: {
          id: true,
          name: true,
          slug: true,
          logoUrl: true,
          organizationId: true,
          ownerUserId: true,
          ...SHOP_HOURS_SELECT,
        },
      }),
    );

    if (!shop) {
      return NextResponse.json({ error: "Boutique introuvable" }, { status: 404 });
    }

    // Brouillons / archivés : réservés au vendeur
    if (product.status === "DRAFT" || product.status === "HIDDEN") {
      const canEdit = session
        ? await assertCanEdit(session.user.id, product.shopId)
        : null;
      if (!canEdit) {
        return NextResponse.json({ error: "Produit introuvable" }, { status: 404 });
      }
    }

    const likesCount = await withDbRetry(() =>
      prisma.productLike.count({ where: { productId: id } }),
    );
    const soldCount = await withDbRetry(() =>
      prisma.order.count({
        where: { productId: id, status: SOLD_ORDER_STATUS_FILTER },
      }),
    );
    const commentsCount = product._count.comments;
    // Vues de la fiche (même source que la liste /api/products).
    const views = await withDbRetry(() =>
      prisma.productDwell.aggregate({
        where: { productId: id },
        _sum: { viewCount: true },
      }),
    );
    const viewsCount = views._sum.viewCount ?? 0;
    let likedByMe = false;
    if (session) {
      const like = await withDbRetry(() =>
        prisma.productLike.findUnique({
          where: {
            userId_productId: { userId: session.user.id, productId: id },
          },
        }),
      );
      likedByMe = Boolean(like);
    }

    const favoriteInfo = await loadFavoriteInfo(session?.user.id, [id]);

    const { _count, ...rest } = product;
    const canManage = session
      ? Boolean(await assertCanEdit(session.user.id, product.shopId))
      : false;
    return NextResponse.json({
      product: {
        ...rest,
        shop,
        likesCount,
        commentsCount,
        viewsCount,
        likedByMe,
        favoritedByMe: favoriteInfo.mine.has(id),
        favoritesCount: favoriteInfo.counts.get(id) ?? 0,
        ordersCount: _count.orders,
        soldCount,
        canDelete: _count.orders === 0,
        canManage,
      },
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Erreur produit";
    console.error("[api/products/:id]", message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }

  try {
    const { id } = await params;
    const body = updateSchema.parse(await req.json());
    const existing = await withDbRetry(() =>
      prisma.product.findUnique({ where: { id } }),
    );
    if (!existing) {
      return NextResponse.json({ error: "Produit introuvable" }, { status: 404 });
    }

    const shop = await assertCanEdit(session.user.id, existing.shopId);
    if (!shop) {
      return NextResponse.json({ error: "Accès refusé" }, { status: 403 });
    }

    let status = body.status;
    // Ne pas forcer SOLD si le vendeur archive / met en brouillon explicitement
    if (
      body.quantity !== undefined &&
      body.status === undefined
    ) {
      const quantity = body.quantity;
      if (quantity <= 0 && existing.status === "ACTIVE") status = "SOLD";
      else if (existing.status === "SOLD" && quantity > 0) status = "ACTIVE";
    }

    const cfg = await getAppConfig();
    const nextImages =
      body.images !== undefined
        ? body.images.slice(0, cfg.maxImages)
        : undefined;
    if (nextImages && nextImages.some((url) => !isAllowedProductMediaUrl(url))) {
      return NextResponse.json(
        { error: "Média invalide: utilisez des fichiers uploadés" },
        { status: 400 },
      );
    }
    const motionCount = (nextImages ?? existing.images).length;
    const nextMotions =
      nextImages !== undefined || body.imageMotions !== undefined
        ? normalizeMotions(
            motionCount,
            body.imageMotions ?? existing.imageMotions,
            cfg.maxImages,
          )
        : undefined;
    if (
      body.priceCents !== undefined &&
      body.priceCents !== existing.priceCents &&
      existing.activePromoId
    ) {
      await withDbRetry(() =>
        prisma.$transaction((tx) => endProductPromo(tx, existing.id, false)),
      );
    }
    const priceChanged =
      body.priceCents !== undefined &&
      body.priceCents !== existing.priceCents;
    const product = await withDbRetry(() =>
      prisma.$transaction(async (tx) => {
        const updated = await tx.product.update({
          where: { id },
          data: {
            ...(body.title !== undefined ? { title: body.title } : {}),
            ...(body.description !== undefined
              ? { description: body.description }
              : {}),
            ...(body.priceCents !== undefined
              ? { priceCents: body.priceCents }
              : {}),
            ...(body.currency !== undefined ? { currency: body.currency } : {}),
            ...(body.quantity !== undefined ? { quantity: body.quantity } : {}),
            ...(body.category !== undefined ? { category: body.category } : {}),
            ...(nextImages !== undefined ? { images: nextImages } : {}),
            ...(body.colors !== undefined ? { colors: body.colors } : {}),
            ...(body.sizes !== undefined ? { sizes: body.sizes } : {}),
            // Prisma ignore les champs absents (undefined).
            ...pickMeasures(body),
            ...(body.location !== undefined ? { location: body.location } : {}),
            ...(body.soundtrackId !== undefined
              ? { soundtrackId: body.soundtrackId }
              : {}),
            ...(body.soundtrackStartMs !== undefined
              ? { soundtrackStartMs: body.soundtrackStartMs }
              : {}),
            ...(nextMotions !== undefined ? { imageMotions: nextMotions } : {}),
            ...(status !== undefined ? { status } : {}),
            ...(body.creatorCommissionBps !== undefined
              ? { creatorCommissionBps: body.creatorCommissionBps }
              : {}),
          },
          include: {
            shop: { select: { id: true, name: true, slug: true } },
            _count: { select: { orders: true } },
          },
        });
        if (priceChanged) {
          await tx.productPriceHistory.create({
            data: {
              productId: updated.id,
              shopId: updated.shopId,
              priceCents: updated.priceCents,
            },
          });
        }
        return updated;
      }),
    );
    const { _count, ...rest } = product;
    revalidatePath(`/product/${id}`);
    revalidatePath("/");
    if (product.shop.slug) revalidatePath(`/shop/${product.shop.slug}`);
    return NextResponse.json({
      product: {
        ...rest,
        ordersCount: _count.orders,
        canDelete: _count.orders === 0,
      },
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Mise à jour impossible";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}

/** Suppression définitive uniquement si aucune commande / paiement lié. */
export async function DELETE(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }

  try {
    const { id } = await params;
    const existing = await withDbRetry(() =>
      prisma.product.findUnique({
        where: { id },
        include: { _count: { select: { orders: true } } },
      }),
    );
    if (!existing) {
      return NextResponse.json({ error: "Produit introuvable" }, { status: 404 });
    }
    const shop = await assertCanEdit(session.user.id, existing.shopId);
    if (!shop) {
      return NextResponse.json({ error: "Accès refusé" }, { status: 403 });
    }

    if (existing._count.orders > 0) {
      return NextResponse.json(
        {
          error:
            "Impossible de supprimer : ce produit est lié à un paiement. Archivez-le à la place.",
          code: "HAS_ORDERS",
          ordersCount: existing._count.orders,
        },
        { status: 409 },
      );
    }

    await withDbRetry(() =>
      prisma.$transaction(async (tx) => {
        await tx.cartItem.deleteMany({ where: { productId: id } });
        await tx.productLike.deleteMany({ where: { productId: id } });
        await tx.conversation.updateMany({
          where: { productId: id },
          data: { productId: null },
        });
        await tx.product.delete({ where: { id } });
      }),
    );

    return NextResponse.json({ ok: true, deleted: id });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Suppression impossible";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
