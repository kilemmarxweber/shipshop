import { revalidatePath } from "next/cache";
import { NextResponse } from "next/server";
import { z } from "zod";
import { storedCategory } from "@/lib/categories";
import { getAppConfig } from "@/lib/content-source";
import { assertCanManageShop, isShopTeamMember } from "@/lib/shop-access";
import { roleCan, stockOnlyIssue, type ShopPermission } from "@/lib/business/roles";
import { linkBpsFor } from "@/lib/creator/creator.server";
import { variantKey } from "@/lib/shipdeal-preorder/variant";
import { prisma, withDbRetry } from "@/lib/prisma";
import { isOwnProduct } from "@/lib/own-product";
import { loadFavoriteInfo } from "@/lib/product-favorites";
import { pickMeasures } from "@/lib/product-measures";
import { logStockChange } from "@/lib/stock-log";
import { measuresShape } from "@/lib/product-measures.server";
import { getSession } from "@/lib/session";
import { APP_CURRENCIES } from "@/lib/money";
import { normalizeMotions, SOUNDTRACK_START_MAX_MS } from "@/lib/montage";
import { SOLD_ORDER_STATUS_FILTER } from "@/lib/sold-orders";
import { SHOP_HOURS_SELECT } from "@/lib/shop-hours";
import { isAllowedProductMediaUrl } from "@/lib/upload-file.server";
import { syncProductVideoMix, type VideoMixView } from "@/lib/video-mix/jobs.server";
import { videoMixInputSchema } from "@/lib/video-mix/schema";
import { endProductPromo } from "@/lib/shiprewards/grant";
import {
  applyProductMontage,
  clearProductMontage,
  montageInputSchema,
  storedMontageInput,
} from "@/lib/product-video/product.server";
import { closedShopMessage, isShopOpen, SHOP_CLOSED_CODE } from "@/lib/shop-open";
import {
  AttributesInputError,
  attributesErrorBody,
  productAttributesUpdate,
  productAttributeView,
} from "@/lib/product-attributes/attributes.server";
import { planVariantUpdate, VariantInputError, variantsInputSchema } from "@/lib/variants/variants";
import { loadVariants, variantsView, writeVariants } from "@/lib/variants/variants.server";
import { checkOptionGroups, hasPaidOptions, OptionInputError } from "@/lib/options/options";
import { loadOptionGroups, writeOptionGroups } from "@/lib/options/options.server";
import { assertNotMedicine, MedicineError } from "@/lib/health/medicine-guard";
import { LotInputError } from "@/lib/lots/lots";
import { nextExpiries } from "@/lib/lots/lots.server";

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
  /** Caractéristiques selon la catégorie, contrôlées seulement quand elles sont envoyées. */
  attributes: z.record(z.string(), z.unknown()).optional(),
  /** Prix, stock et référence par couleur × taille ; [] = plus de variantes. */
  variants: variantsInputSchema.optional(),
  /** Groupes d'options (accompagnements, suppléments) ; [] = plus d'options. Vérifiés à part. */
  optionGroups: z.unknown().optional(),
  location: z.string().max(200).optional().nullable(),
  soundtrackId: z.string().min(1).optional().nullable(),
  soundtrackStartMs: z.number().int().min(0).max(SOUNDTRACK_START_MAX_MS).optional(),
  imageMotions: z.array(z.string().max(24)).max(12).optional(),
  /** Vidéo produit : nouveau modèle ou durée ; null = vidéo retirée. */
  montage: montageInputSchema.optional().nullable(),
  /** Musique mixée dans la vidéo ; null = retour à la vidéo d'origine. */
  videoMix: videoMixInputSchema.optional().nullable(),
  status: z.enum(["DRAFT", "ACTIVE", "SOLD", "HIDDEN"]).optional(),
  creatorCommissionBps: z.number().int().min(0).max(5000).optional(),
});


/** Propriétaire, équipe Kuetu Shop, ou équipier dont le rôle donne cette permission. */
async function assertCanEdit(userId: string, shopId: string, permission: ShopPermission) {
  const access = await assertCanManageShop(userId, shopId, permission);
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
          isActive: true,
          businessType: { select: { id: true, label: true, isActive: true } },
          ...SHOP_HOURS_SELECT,
        },
      }),
    );

    if (!shop) {
      return NextResponse.json({ error: "Business introuvable" }, { status: 404 });
    }

    // Brouillons, archivés et boutiques fermées : réservés au vendeur
    if (product.status === "DRAFT" || product.status === "HIDDEN" || !isShopOpen(shop)) {
      const canEdit = session
        ? await assertCanEdit(session.user.id, product.shopId, "catalog.read")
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
    const attributeView = await productAttributeView(product);
    const editAccess = session
      ? await assertCanManageShop(session.user.id, product.shopId, "catalog.write")
      : null;
    const canManage = Boolean(editAccess?.ok);
    /** ShopBoost se paie avec le solde du propriétaire : pas pour son équipe. */
    const canBoost = Boolean(editAccess?.ok && roleCan(editAccess.role, "owner"));
    const canPromo = Boolean(editAccess?.ok && roleCan(editAccess.role, "promo.manage"));
    const variants = await withDbRetry(() => loadVariants(prisma, id));
    const optionGroups = await withDbRetry(() => loadOptionGroups(prisma, id));
    // Suivi par lot : date de péremption du prochain lot vendu (par variante).
    const expiries = product.lotTracking ? await withDbRetry(() => nextExpiries(prisma, id)) : {};
    return NextResponse.json({
      product: {
        ...rest,
        /** Le vendeur lit son réglage ; les autres, ce que leur lien rapporte. */
        creatorCommissionBps: canManage ? rest.creatorCommissionBps : await linkBpsFor(session?.user.id, rest),
        ...attributeView,
        /** Prix payé et stock par couleur × taille ; [] = article sans variantes. */
        variants: variantsView(product, variants, canManage),
        /** Accompagnements et suppléments ; [] = aucun choix à faire. */
        optionGroups,
        /** Péremption du prochain lot vendu, par variante ("" : article simple). */
        expiries,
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
        canBoost,
        canPromo,
        /** Sa propre boutique (ou son équipe) : l'achat est refusé, autant le dire avant. */
        own:
          isOwnProduct(shop.ownerUserId, session?.user.id) ||
          (session ? await isShopTeamMember(prisma, shop.id, session.user.id) : false),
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

    const access = await assertCanManageShop(session.user.id, existing.shopId, "stock.write");
    const shop = access.ok ? access.shop : null;
    if (!shop) {
      return NextResponse.json({ error: "Accès refusé" }, { status: 403 });
    }
    // Gestionnaire des stocks : le stock, rien d'autre (ni prix, ni variante en plus).
    if (!roleCan(access.role, "catalog.write")) {
      const current = await withDbRetry(() => loadVariants(prisma, id));
      const issue = stockOnlyIssue(body, current, variantKey);
      if (issue) {
        return NextResponse.json({ error: issue, code: "ROLE_STOCK_ONLY" }, { status: 403 });
      }
    }

    // Variantes : le stock et le prix de l'article en découlent.
    const storedVariants = await withDbRetry(() => loadVariants(prisma, id));
    const variantPlan = planVariantUpdate({
      product: { colors: body.colors ?? existing.colors, sizes: body.sizes ?? existing.sizes },
      optionsChanged: body.colors !== undefined || body.sizes !== undefined,
      stored: storedVariants,
      variants: body.variants,
      current: existing,
      priceCents: body.priceCents,
      quantity: body.quantity,
      currencyChanged: body.currency !== undefined && body.currency !== existing.currency,
    });
    const derived = variantPlan.derived;
    // Médicaments : refusés (titre ou description modifiés).
    if (body.title !== undefined || body.description !== undefined) {
      assertNotMedicine(body.title ?? existing.title, body.description ?? existing.description);
    }
    // Options : relues entièrement quand elles sont envoyées.
    const optionRows = body.optionGroups !== undefined ? checkOptionGroups(body.optionGroups) : null;
    const currencyChanged = body.currency !== undefined && body.currency !== existing.currency;
    if (currencyChanged && !optionRows && hasPaidOptions(await withDbRetry(() => loadOptionGroups(prisma, id)))) {
      throw new OptionInputError(
        "Les suppléments sont dans l'ancienne devise : renvoie-les avec la nouvelle",
        "OPTION_PRICE",
        409,
      );
    }
    // Variantes inchangées : on ne réécrit ni le stock ni le prix.
    const nextQuantity = derived ? (variantPlan.rows ? derived.quantity : undefined) : body.quantity;
    const nextPrice = derived ? derived.priceCents : body.priceCents;
    // Suivi par lot : le stock ne se règle qu'en ajoutant ou corrigeant un lot.
    if (existing.lotTracking) {
      const rows = variantPlan.rows;
      const next = new Map(rows?.map((row) => [row.variantKey, row.quantity]));
      const stockChanged =
        (nextQuantity !== undefined && nextQuantity !== existing.quantity) ||
        Boolean(rows && storedVariants.some((row) => (next.get(row.variantKey) ?? 0) !== row.quantity)) ||
        Boolean(rows?.some((row) => !storedVariants.some((old) => old.variantKey === row.variantKey) && row.quantity > 0));
      if (stockChanged) {
        throw new LotInputError("Le stock de cet article suit ses lots : ajoute ou corrige un lot", "LOT_STOCK", 409);
      }
    }

    let status = body.status;
    // Ne pas forcer SOLD si le vendeur archive / met en brouillon explicitement
    if (
      nextQuantity !== undefined &&
      body.status === undefined
    ) {
      const quantity = nextQuantity;
      if (quantity <= 0 && existing.status === "ACTIVE") status = "SOLD";
      else if (existing.status === "SOLD" && quantity > 0) status = "ACTIVE";
    }
    if (status === "ACTIVE" && existing.status !== "ACTIVE" && !isShopOpen(shop)) {
      return NextResponse.json(
        { error: closedShopMessage(shop), code: SHOP_CLOSED_CODE },
        { status: 409 },
      );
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
    const endPromo = derived
      ? derived.endPromo
      : nextPrice !== undefined && nextPrice !== existing.priceCents && Boolean(existing.activePromoId);
    if (endPromo) {
      await withDbRetry(() =>
        prisma.$transaction((tx) => endProductPromo(tx, existing.id, false)),
      );
    }
    const priceChanged =
      nextPrice !== undefined &&
      nextPrice !== existing.priceCents;
    const nextCategory =
      body.category !== undefined
        ? storedCategory(body.category, body.title ?? existing.title)
        : existing.category;
    // Ancien article : rien ne change tant que ni ses caractéristiques ni sa catégorie ne changent.
    const attributeData = await productAttributesUpdate(existing, nextCategory, body.attributes);
    const product = await withDbRetry(() =>
      prisma.$transaction(async (tx) => {
        // Lu ici : une vente a pu passer depuis la lecture du début.
        const before =
          nextQuantity === undefined
            ? null
            : await tx.product.findUnique({ where: { id }, select: { quantity: true } });
        if (variantPlan.rows) await writeVariants(tx, id, variantPlan.rows);
        if (optionRows) await writeOptionGroups(tx, id, optionRows);
        const updated = await tx.product.update({
          where: { id },
          data: {
            ...(body.title !== undefined ? { title: body.title } : {}),
            ...(body.description !== undefined
              ? { description: body.description }
              : {}),
            ...(nextPrice !== undefined
              ? { priceCents: nextPrice }
              : {}),
            ...(derived?.compareAtCents !== undefined
              ? { compareAtCents: derived.compareAtCents }
              : {}),
            ...(body.currency !== undefined ? { currency: body.currency } : {}),
            ...(nextQuantity !== undefined ? { quantity: nextQuantity } : {}),
            ...(body.category !== undefined ? { category: nextCategory } : {}),
            ...attributeData,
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
        if (before && nextQuantity !== undefined) {
          await logStockChange(tx, {
            shopId: updated.shopId,
            productId: updated.id,
            delta: nextQuantity - before.quantity,
            actorUserId: session.user.id,
            note: "Stock corrigé par le Business",
          });
        }
        return updated;
      }),
    );
    // Vidéo produit : refaite si le modèle, les photos, le son ou les textes
    // (titre, prix) changent. L'ancien rendu en cours est annulé.
    let montageJob = null;
    let montageFields: Record<string, unknown> = {};
    if (body.montage === null) {
      await clearProductMontage(id).catch(() => undefined);
      montageFields = { montage: null, montageStatus: null, montageVideoUrl: null };
    } else {
      const input = body.montage ?? storedMontageInput(existing.montage);
      const touched =
        body.montage !== undefined ||
        (body.title !== undefined && body.title !== existing.title) ||
        priceChanged ||
        (body.currency !== undefined && body.currency !== existing.currency) ||
        nextImages !== undefined ||
        body.soundtrackId !== undefined ||
        body.soundtrackStartMs !== undefined;
      if (input && touched) {
        const video = await applyProductMontage({
          userId: session.user.id,
          product,
          shopName: product.shop.name,
          montage: input,
        });
        if (video) {
          montageJob = video.montageJob;
          const ready = video.montageJob.status === "DONE" && video.montageJob.outputUrl;
          montageFields = {
            montage: video.montage,
            montageStatus: ready ? "READY" : "QUEUED",
            ...(ready ? { montageVideoUrl: video.montageJob.outputUrl } : {}),
          };
        }
      }
    }
    // Musique mixée dans la vidéo : refaite si le son, le passage, les
    // médias ou les réglages changent (sinon rien ne bouge).
    let videoMixes: VideoMixView[] | undefined;
    let mixedImages: string[] | undefined;
    if (
      body.videoMix !== undefined ||
      body.soundtrackId !== undefined ||
      body.soundtrackStartMs !== undefined ||
      nextImages !== undefined
    ) {
      try {
        videoMixes = await syncProductVideoMix({
          userId: session.user.id,
          productId: id,
          settings: body.videoMix,
        });
        const fresh = await prisma.product.findUnique({ where: { id }, select: { images: true } });
        if (fresh && fresh.images.some((url, i) => url !== product.images[i])) mixedImages = fresh.images;
      } catch (error) {
        console.error("[products] mixage non lancé", error);
      }
    }
    const { _count, ...rest } = product;
    const savedVariants = variantPlan.rows ?? storedVariants;
    revalidatePath(`/product/${id}`);
    revalidatePath("/");
    if (product.shop.slug) revalidatePath(`/shop/${product.shop.slug}`);
    return NextResponse.json({
      product: {
        ...rest,
        ...montageFields,
        ...(mixedImages ? { images: mixedImages } : {}),
        ordersCount: _count.orders,
        canDelete: _count.orders === 0,
        variants: variantsView(product, savedVariants, true),
        optionGroups: await withDbRetry(() => loadOptionGroups(prisma, id)),
      },
      montageJob,
      ...(videoMixes ? { videoMixes } : {}),
    });
  } catch (error) {
    if (error instanceof AttributesInputError) {
      return NextResponse.json(attributesErrorBody(error), { status: error.status });
    }
    if (
      error instanceof VariantInputError ||
      error instanceof OptionInputError ||
      error instanceof LotInputError ||
      error instanceof MedicineError
    ) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    }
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
    const shop = await assertCanEdit(session.user.id, existing.shopId, "catalog.write");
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
