import { enrichLiveTeasers } from "@/lib/growth/enrich-live-teasers";
import { endAbandonedLives } from "@/lib/growth/live-abandoned";
import { endActiveLivesForHost } from "@/lib/growth/live-backdrop-purge";
import { notifySubscribersLiveStarted } from "@/lib/growth/live-notify";
import { LIVE_SHOWCASE_MAX, showcaseRow } from "@/lib/growth/live-overlays";
import {
  latestShopProductId,
  listSellerLiveShops,
} from "@/lib/growth/live-shop";
import { acceptedPromoterShops } from "@/lib/creator/creator.server";
import { prisma, withDbRetry } from "@/lib/prisma";
import { getSession } from "@/lib/session";
import { NextResponse } from "next/server";
import { z } from "zod";

const schema = z.object({
  title: z.string().min(2).max(80),
  productId: z.string().optional().nullable(),
});

export async function GET() {
  // Un direct fini ne reste pas proposé ; en cas d'échec, la liste sort quand même.
  await endAbandonedLives().catch((error) => console.error("[api/growth/lives] abandonnés", error));
  const lives = await withDbRetry(() =>
    prisma.creatorLive.findMany({
      where: { status: { in: ["LIVE", "PAUSED"] } },
      orderBy: { startedAt: "desc" },
      take: 30,
      select: {
        id: true,
        title: true,
        status: true,
        startedAt: true,
        giftCents: true,
        viewerPeak: true,
        pauseReason: true,
        user: { select: { id: true, name: true, image: true } },
        product: {
          select: {
            id: true,
            title: true,
            images: true,
            priceCents: true,
            currency: true,
            shop: {
              select: { name: true, slug: true, logoUrl: true },
            },
          },
        },
      },
    }),
  );
  const enriched = await enrichLiveTeasers(lives);
  return NextResponse.json({ lives: enriched });
}

export async function POST(req: Request) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }
  // Live ouvert à tous les vendeurs (boutique active), sans badge ni seuil
  // d'abonnés. Réservé aux vendeurs : il présente les produits de sa boutique.
  const shops = await listSellerLiveShops(session.user.id);
  // ShopCreator : boutiques d'autres vendeurs qui l'acceptent (revérifié ici,
  // sans se fier à l'app). Il présente leur catalogue, sans autre droit.
  const promoShops = (await acceptedPromoterShops(session.user.id)).filter(
    (row) => !shops.some((own) => own.id === row.id),
  );
  if (!shops.length && !promoShops.length) {
    return NextResponse.json(
      { error: "Le live est réservé aux vendeurs : crée ton Business d'abord" },
      { status: 403 },
    );
  }
  try {
    const raw = (await req.json().catch(() => ({}))) as {
      title?: string;
      productId?: string | null;
      /** Boutique qui diffuse (vendeur avec plusieurs boutiques). */
      shopId?: string | null;
      /** true = viewers peuvent demander à monter (défaut : live host-only) */
      allowGuests?: boolean;
      /** Articles choisis pour ce direct, dans l'ordre : les spectateurs les voient. */
      productIds?: unknown;
    };
    const title = (raw.title ?? "").trim() || "Live shopping";
    const body = schema.parse({
      title,
      productId: raw.productId ?? null,
    });
    let shop = shops[0] ?? promoShops[0];
    if (raw.shopId) {
      const picked = [...shops, ...promoShops].find((row) => row.id === raw.shopId);
      if (!picked) {
        return NextResponse.json(
          { error: "Ce Business n'est pas le tien" },
          { status: 403 },
        );
      }
      shop = picked;
    }
    let productId = body.productId ?? null;
    if (productId) {
      const product = await withDbRetry(() =>
        prisma.product.findUnique({
          where: { id: productId! },
          select: { shopId: true },
        }),
      );
      const owned = [...shops, ...promoShops].find((row) => row.id === product?.shopId);
      if (!owned || (raw.shopId && owned.id !== raw.shopId)) {
        return NextResponse.json(
          { error: "Seuls les produits de ton Business passent en live" },
          { status: 403 },
        );
      }
      shop = owned;
    } else {
      // Fixe la boutique du live (catalogue, nom, logo) via son dernier produit.
      productId = await latestShopProductId(shop.id);
    }
    // Sélection : articles en vente de ce Business seulement, le reste est ignoré.
    const wanted = Array.isArray(raw.productIds)
      ? raw.productIds.filter((id): id is string => typeof id === "string").slice(0, LIVE_SHOWCASE_MAX)
      : [];
    const onSale = wanted.length
      ? await withDbRetry(() =>
          prisma.product.findMany({
            where: { id: { in: wanted }, shopId: shop.id, status: "ACTIVE" },
            select: { id: true },
          }),
        )
      : [];
    const showcase = wanted.filter((id) => onSale.some((row) => row.id === id));
    const guestJoinLocked = raw.allowGuests !== true;
    const creatorPromo = !shops.some((own) => own.id === shop.id);
    await endActiveLivesForHost(session.user.id);
    const live = await withDbRetry(() =>
      prisma.creatorLive.create({
        data: {
          userId: session.user.id,
          title: body.title,
          productId,
          status: "LIVE",
          lastHeartbeatAt: new Date(),
          plannedMinutes: 60,
          cameraOn: true,
          guestJoinLocked,
          creatorPromo,
          ...(showcase.length ? { overlays: [showcaseRow(showcase)] } : {}),
        },
      }),
    );
    // Abonnés de la boutique (et du vendeur) : cloche + push, sans bloquer.
    // Live d'un promoteur : ses abonnés à lui, sous son nom (le Business a
    // accepté d'être présenté, pas qu'un autre écrive à ses abonnés).
    void notifySubscribersLiveStarted({
      hostUserId: session.user.id,
      hostName: creatorPromo
        ? session.user.name || "Un promoteur"
        : shop.name || session.user.name || "Business",
      shopId: creatorPromo ? null : shop.id,
      liveId: live.id,
      liveTitle: live.title,
    });
    return NextResponse.json({ live });
  } catch (error) {
    console.error("[api/growth/lives] POST", error);
    if (error instanceof z.ZodError) {
      return NextResponse.json(
        { error: "Titre invalide (2–80 caractères)" },
        { status: 400 },
      );
    }
    const message = error instanceof Error ? error.message : "";
    if (
      message.includes("column") ||
      message.includes("Unknown arg") ||
      message.includes("Unknown field")
    ) {
      return NextResponse.json(
        {
          error:
            "Schéma live pas à jour — redémarrez `pnpm dev` après la migration",
        },
        { status: 400 },
      );
    }
    return NextResponse.json({ error: "Live impossible" }, { status: 400 });
  }
}
