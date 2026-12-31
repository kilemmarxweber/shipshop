/**
 * Boutiques près de l'acheteur, pour le fil « Pour toi ».
 *
 * GET ?lat=&lng= → { shops, alerts }
 * - shops : boutiques à moins de 15 km, classées par proximité, articles
 *   que l'acheteur a aimés chez elles, popularité et goûts ;
 * - alerts : boutique toute proche (≤ 1,5 km) qui a un article qu'il a aimé
 *   ou un article très aimé. Une notification (cloche + push) au plus par
 *   jour, sans doublon.
 */
import { OPEN_SHOP } from "@/lib/shop-open";
import { NextResponse } from "next/server";

import { loadBuyerTaste } from "@/lib/buyer-taste";
import { enqueueNotificationSafe } from "@/lib/notify/engine";
import { prisma, withDbRetry } from "@/lib/prisma";
import { takeRateLimit } from "@/lib/rate-limit";
import { getSession } from "@/lib/session";
import { haversineKm } from "@/lib/shipping";

const BOX_DEG = 0.14; // ~15 km
const MAX_KM = 15;
const ALERT_KM = 1.5;
/** Article « très aimé » : au moins N likes. */
const HOT_LIKES = 12;
const MAX_SHOPS = 8;
/** Photos montrées par boutique dans la carte (vitrine). */
const PREVIEWS = 4;

type NearbyShop = {
  id: string;
  slug: string;
  name: string;
  logoUrl: string | null;
  km: number;
  productsCount: number;
  likedByMe: number;
  likes: number;
  topProduct: {
    id: string;
    title: string;
    image: string | null;
    likes: number;
  } | null;
  /** Vitrine : articles aimés par l'acheteur d'abord, puis les plus aimés. */
  previews: { id: string; image: string }[];
};

type NearbyAlert = {
  shopId: string;
  slug: string;
  shopName: string;
  km: number;
  productId: string;
  productTitle: string;
  image: string | null;
  reason: "liked" | "popular";
};

const isVideo = (url: string) => /\.(mp4|webm|mov|m4v|mkv|avi|3gp)$/i.test(url);

function distanceLabel(km: number) {
  return km < 1 ? `${Math.max(50, Math.round(km * 1000 / 50) * 50)} m` : `${km.toFixed(1).replace(".", ",")} km`;
}

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const lat = Number.parseFloat(searchParams.get("lat") ?? "");
  const lng = Number.parseFloat(searchParams.get("lng") ?? "");
  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    Math.abs(lat) > 90 ||
    Math.abs(lng) > 180
  ) {
    return NextResponse.json({ error: "Position invalide" }, { status: 400 });
  }
  const session = await getSession();
  const limiter = session?.user.id ?? req.headers.get("x-forwarded-for") ?? "local";
  if (!takeRateLimit(`feed-nearby:${limiter}`, 60, 10 * 60_000)) {
    return NextResponse.json({ shops: [], alerts: [] });
  }

  const shopsRaw = await withDbRetry(() =>
    prisma.shop.findMany({
      where: {
        ...OPEN_SHOP,
        isOccasionStall: false,
        lat: { gte: lat - BOX_DEG, lte: lat + BOX_DEG },
        lng: { gte: lng - BOX_DEG, lte: lng + BOX_DEG },
        products: { some: { status: "ACTIVE" } },
      },
      select: { id: true, slug: true, name: true, logoUrl: true, lat: true, lng: true },
      take: 200,
    }),
  );
  const withKm = shopsRaw
    .map((shop) => ({ ...shop, km: haversineKm(lat, lng, shop.lat, shop.lng) }))
    .filter((shop) => shop.km <= MAX_KM);
  if (!withKm.length) return NextResponse.json({ shops: [], alerts: [] });
  const allShopIds = withKm.map((s) => s.id);

  const [liked, taste] = await Promise.all([
    session
      ? withDbRetry(() =>
          prisma.productLike.findMany({
            where: {
              userId: session.user.id,
              product: { shopId: { in: allShopIds }, status: "ACTIVE" },
            },
            orderBy: { createdAt: "desc" },
            take: 200,
            select: { productId: true, product: { select: { shopId: true } } },
          }),
        )
      : Promise.resolve([]),
    session ? loadBuyerTaste(session.user.id).catch(() => null) : Promise.resolve(null),
  ]);

  const likedIds = new Set(liked.map((l) => l.productId));
  const likedByShop = new Map<string, number>();
  for (const l of liked) {
    likedByShop.set(l.product.shopId, (likedByShop.get(l.product.shopId) ?? 0) + 1);
  }
  // Pré-classement sans les articles, puis articles des 20 meilleures.
  const prelim = (shop: (typeof withKm)[number]) =>
    3 * Math.exp(-shop.km / 3) +
    2.5 * Math.min(1, (likedByShop.get(shop.id) ?? 0) / 2) +
    1.5 * (taste?.shopIds.get(shop.id) ?? 0);
  const shortlist = [...withKm].sort((a, b) => prelim(b) - prelim(a)).slice(0, 20);
  const products = await withDbRetry(() =>
    prisma.product.findMany({
      where: { shopId: { in: shortlist.map((s) => s.id) }, status: "ACTIVE" },
      orderBy: [{ likes: { _count: "desc" } }, { updatedAt: "desc" }],
      take: 400,
      select: {
        id: true,
        title: true,
        images: true,
        shopId: true,
        _count: { select: { likes: true } },
      },
    }),
  );
  const byShop = new Map<string, typeof products>();
  for (const p of products) {
    const list = byShop.get(p.shopId) ?? [];
    list.push(p);
    byShop.set(p.shopId, list);
  }
  const still = (images: string[]) => images.find((u) => !isVideo(u)) ?? images[0] ?? null;

  const scored = shortlist.map((shop) => {
    const list = byShop.get(shop.id) ?? [];
    const likes = list.reduce((sum, p) => sum + p._count.likes, 0);
    const likedByMe = likedByShop.get(shop.id) ?? 0;
    // Article mis en avant : un que l'acheteur aime, sinon le plus aimé.
    const top = list.find((p) => likedIds.has(p.id)) ?? list[0] ?? null;
    const previews: NearbyShop["previews"] = [];
    for (const p of [
      ...list.filter((p) => likedIds.has(p.id)),
      ...list.filter((p) => !likedIds.has(p.id)),
    ]) {
      const image = still(p.images);
      if (image) previews.push({ id: p.id, image });
      if (previews.length >= PREVIEWS) break;
    }
    const score = prelim(shop) + 0.8 * Math.log1p(likes);
    const out: NearbyShop = {
      id: shop.id,
      slug: shop.slug,
      name: shop.name,
      logoUrl: shop.logoUrl,
      km: Math.round(shop.km * 100) / 100,
      productsCount: list.length,
      likedByMe,
      likes,
      topProduct: top
        ? { id: top.id, title: top.title, image: still(top.images), likes: top._count.likes }
        : null,
      previews,
    };
    return { out, score, list };
  });
  scored.sort((a, b) => b.score - a.score);

  const alerts: NearbyAlert[] = [];
  for (const { out, list } of [...scored].sort((a, b) => a.out.km - b.out.km)) {
    if (out.km > ALERT_KM || alerts.length >= 2) continue;
    const likedHere = list.find((p) => likedIds.has(p.id));
    const hot = list.find((p) => p._count.likes >= HOT_LIKES);
    const pick = likedHere ?? hot;
    if (!pick) continue;
    alerts.push({
      shopId: out.id,
      slug: out.slug,
      shopName: out.name,
      km: out.km,
      productId: pick.id,
      productTitle: pick.title,
      image: still(pick.images),
      reason: likedHere ? "liked" : "popular",
    });
  }

  // Une alerte poussée par jour au plus (cloche + push), jamais en double.
  const first = alerts[0];
  if (session && first) {
    const day = new Date().toISOString().slice(0, 10);
    const where = distanceLabel(first.km);
    void enqueueNotificationSafe({
      userId: session.user.id,
      eventType: "nearby_shop",
      category: "recommendations",
      priority: "low",
      title:
        first.reason === "liked"
          ? `${first.shopName} est à ${where}`
          : `Très aimé près de toi (${where})`,
      body:
        first.reason === "liked"
          ? `« ${first.productTitle} » que tu as aimé est disponible tout près.`
          : `« ${first.productTitle} » chez ${first.shopName} plaît beaucoup. Passe le voir !`,
      href: `/shop/${first.slug}?product=${first.productId}`,
      data: { shopId: first.shopId, productId: first.productId },
      dedupeKey: `nearby:${session.user.id}:${day}`,
      groupKey: "nearby",
      expiresInMs: 3 * 3_600_000,
    });
  }

  return NextResponse.json({
    shops: scored.slice(0, MAX_SHOPS).map((s) => s.out),
    alerts,
  });
}
