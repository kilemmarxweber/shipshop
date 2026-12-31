import { NextResponse } from "next/server";
import { z } from "zod";

import { prisma, withDbRetry } from "@/lib/prisma";
import { enforceApiSecurity } from "@/lib/security";
import { getSession } from "@/lib/session";
import { assertCanManageShop } from "@/lib/shop-access";
import {
  schedulePurgeExpiredStories,
  STORY_TTL_MS,
} from "@/lib/shop-stories.server";
import { relativeUploadPathFromUrl } from "@/lib/upload-file.server";
import { isShopOpen, OPEN_SHOP, TYPE_ACTIVE } from "@/lib/shop-open";

const MAX_ACTIVE_PER_SHOP = 30;

const storySelect = {
  id: true,
  shopId: true,
  mediaUrl: true,
  caption: true,
  productId: true,
  createdAt: true,
  expiresAt: true,
} as const;

/**
 * GET ?shopId=…            → stories actives de la boutique + droit de publier.
 * GET ?shopIds=a,b,c       → ids des boutiques qui ont au moins une story active.
 */
export async function GET(req: Request) {
  const session = await getSession();
  const blocked = await enforceApiSecurity({
    request: req,
    bucket: "growth",
    session,
  });
  if (blocked) return blocked;
  schedulePurgeExpiredStories();

  const { searchParams } = new URL(req.url);
  const now = new Date();

  const idsParam = searchParams.get("shopIds");
  if (idsParam !== null) {
    const ids = [
      ...new Set(
        idsParam
          .split(",")
          .map((id) => id.trim())
          .filter(Boolean),
      ),
    ].slice(0, 60);
    if (!ids.length) return NextResponse.json({ shopIds: [] });
    const rows = await withDbRetry(() =>
      prisma.shopStory.groupBy({
        by: ["shopId"],
        where: { shopId: { in: ids }, shop: OPEN_SHOP, expiresAt: { gt: now } },
      }),
    );
    return NextResponse.json({ shopIds: rows.map((row) => row.shopId) });
  }

  const shopId = searchParams.get("shopId")?.trim();
  if (!shopId) {
    return NextResponse.json({ error: "shopId requis" }, { status: 400 });
  }
  const shop = await withDbRetry(() =>
    prisma.shop.findUnique({
      where: { id: shopId },
      select: { id: true, name: true, slug: true, logoUrl: true, isActive: true, businessType: TYPE_ACTIVE },
    }),
  );
  if (!shop) {
    return NextResponse.json(
      { error: "Business introuvable" },
      { status: 404 },
    );
  }
  const [stories, access] = await Promise.all([
    withDbRetry(() =>
      prisma.shopStory.findMany({
        where: { shopId, expiresAt: { gt: now } },
        orderBy: { createdAt: "asc" },
        take: MAX_ACTIVE_PER_SHOP,
        select: storySelect,
      }),
    ),
    session
      ? assertCanManageShop(session.user.id, shopId)
      : Promise.resolve(null),
  ]);
  if (!isShopOpen(shop) && !access?.ok) {
    return NextResponse.json({ error: "Business introuvable" }, { status: 404 });
  }
  return NextResponse.json({
    shop,
    stories,
    canPost: Boolean(access?.ok),
  });
}

const createSchema = z.object({
  shopId: z.string().min(1),
  media: z.array(z.string().min(1).max(2048)).min(1).max(10),
  caption: z.string().trim().max(300).optional(),
  productId: z.string().min(1).optional().nullable(),
});

/** Publier une ou plusieurs stories : réservé au vendeur de la boutique. */
export async function POST(req: Request) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }
  const blocked = await enforceApiSecurity({
    request: req,
    bucket: "growth",
    session,
  });
  if (blocked) return blocked;

  const parsed = createSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Story invalide" }, { status: 400 });
  }
  const body = parsed.data;
  schedulePurgeExpiredStories();

  const access = await assertCanManageShop(session.user.id, body.shopId);
  if (!access.ok) {
    return NextResponse.json(
      {
        error:
          access.status === 404
            ? "Business introuvable"
            : "Seul le vendeur du Business peut publier une story",
      },
      { status: access.status },
    );
  }

  const media = [...new Set(body.media.map((url) => url.trim()))].filter(
    Boolean,
  );
  if (media.some((url) => !relativeUploadPathFromUrl(url))) {
    return NextResponse.json(
      { error: "Média invalide : utilise des fichiers uploadés" },
      { status: 400 },
    );
  }

  let productId: string | null = body.productId ?? null;
  if (productId) {
    const product = await withDbRetry(() =>
      prisma.product.findFirst({
        where: { id: productId!, shopId: body.shopId },
        select: { id: true },
      }),
    );
    productId = product?.id ?? null;
  }

  const now = new Date();
  const activeCount = await withDbRetry(() =>
    prisma.shopStory.count({
      where: { shopId: body.shopId, expiresAt: { gt: now } },
    }),
  );
  if (activeCount + media.length > MAX_ACTIVE_PER_SHOP) {
    return NextResponse.json(
      { error: `Maximum ${MAX_ACTIVE_PER_SHOP} stories actives` },
      { status: 400 },
    );
  }

  const expiresAt = new Date(now.getTime() + STORY_TTL_MS);
  const stories = await withDbRetry(() =>
    prisma.$transaction(
      media.map((mediaUrl, index) =>
        prisma.shopStory.create({
          data: {
            shopId: body.shopId,
            authorUserId: session.user.id,
            mediaUrl,
            caption: body.caption || null,
            productId,
            // Ordre conservé : chaque média a un instant de création distinct.
            createdAt: new Date(now.getTime() + index),
            expiresAt,
          },
          select: storySelect,
        }),
      ),
    ),
  );
  return NextResponse.json({ stories }, { status: 201 });
}
