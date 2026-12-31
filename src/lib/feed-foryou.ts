/**
 * Fil « Pour toi » : classement sur un vivier large, pas seulement les 16
 * derniers articles publiés (sinon tout le monde voit les mêmes produits).
 *
 * Vivier = récents + proches de l'utilisateur + meilleures ventes + promos
 *        + ses goûts (catégories / boutiques aimées ou regardées ≥ 30 s).
 * Score = signaux de `feedRankScore` (vidéo, proximité, boost, goûts…)
 *       + ventes, promo, boutique vérifiée
 *       − déjà vus récemment
 *       + petite part de hasard propre à la session (graine) pour varier.
 * Puis mélange : jamais deux fois la même boutique ni le même article (photos
 * identiques chez deux vendeurs) dans une fenêtre courte.
 *
 * Pagination : curseur `fy:<graine>:<offset>`. Même graine → même ordre,
 * donc pas de doublon entre les pages d'une même session.
 */
import { categoryFilter } from "@/lib/categories";
import { feedRankScore, type GeoPoint } from "@/lib/feed-rank";
import { prisma, withDbRetry } from "@/lib/prisma";
import { haversineKm } from "@/lib/shipping";
import { soldOrdersCount } from "@/lib/sold-orders";
import type { BuyerTaste } from "@/lib/taste-tokens";

const RECENT_POOL = 160;
const NEAR_POOL = 160;
const BEST_SELLERS_POOL = 100;
const PROMO_POOL = 80;
const TASTE_POOL = 140;
/** Boutique aimée à moins de N km : bonus « près de chez toi ». */
const LIKED_NEAR_KM = 6;
/** ~25 km autour de l'utilisateur. */
const NEAR_BOX_DEG = 0.22;
/** Pas deux articles de la même boutique parmi les N dernières cartes. */
const SHOP_SPACING = 6;
/** Pas deux fois le même article (même titre, autre boutique) sur N cartes. */
const TITLE_SPACING = 24;
/** Fenêtre de recherche pour respecter l'espacement. */
const SPREAD_LOOKAHEAD = 40;
/** Amplitude du hasard de session (en points de score). */
const JITTER = 4;
const SEEN_WINDOW_MS = 3 * 86_400_000;
/**
 * Tête du fil : tirage pondéré parmi les N meilleurs, propre à chaque
 * ouverture. Les meilleurs restent favoris, mais le 1er produit change.
 */
const HEAD_WINDOW = 48;
/** Écart de score qui divise par ~e les chances d'être tiré devant. */
const HEAD_TEMPERATURE = 2.5;

const POOL_SELECT = {
  id: true,
  shopId: true,
  title: true,
  category: true,
  createdAt: true,
  images: true,
  priceCents: true,
  compareAtCents: true,
  promoPercent: true,
  promoTier: true,
  // ShopCreator : le lien partagé depuis le fil porte le code du promoteur.
  creatorCommissionBps: true,
  _count: { select: { likes: true, comments: true, orders: soldOrdersCount } },
} as const;

/** Ce que le classement lit du Business : chargé une seule fois pour tout le vivier. */
const POOL_SHOP_SELECT = {
  id: true,
  lat: true,
  lng: true,
  owner: { select: { sellerKyc: { select: { status: true } } } },
} as const;

type PoolProduct = Awaited<ReturnType<typeof loadPoolRows>>[number];
type PoolShop = Awaited<ReturnType<typeof loadPoolShops>>[number];
type PoolRow = PoolProduct & { shop: PoolShop };

/**
 * Récents, meilleures ventes et promos sont les mêmes pour tout le monde :
 * gardés une minute en mémoire. La page affichée revérifie les filtres, un
 * article vendu ou masqué entre-temps ne sort donc pas.
 */
const SHARED_TTL_MS = 60_000;
const sharedPools = new Map<string, { at: number; rows: Promise<PoolProduct[]> }>();

/** Un article vient d'être publié : il doit apparaître tout de suite. */
export function clearFeedPools() {
  sharedPools.clear();
}

function sharedPool(where: object, orderBy: object, take: number) {
  const key = JSON.stringify([where, orderBy, take]);
  const hit = sharedPools.get(key);
  if (hit && Date.now() - hit.at < SHARED_TTL_MS) return hit.rows;
  // Une entrée par catégorie filtrée : on repart de zéro plutôt que de grossir.
  if (sharedPools.size >= 60) sharedPools.clear();
  const rows = loadPoolRows(where, orderBy, take);
  sharedPools.set(key, { at: Date.now(), rows });
  rows.catch(() => sharedPools.delete(key));
  return rows;
}

function loadPoolShops(ids: string[]) {
  return withDbRetry(() => prisma.shop.findMany({ where: { id: { in: ids } }, select: POOL_SHOP_SELECT }));
}

function loadPoolRows(where: object, orderBy: object, take: number) {
  return withDbRetry(() =>
    prisma.product.findMany({
      where: where as never,
      orderBy: orderBy as never,
      take,
      select: POOL_SELECT,
    }),
  );
}

export type ForYouCursor = { seed: string; offset: number };

/** `fy:<graine>:<offset>` ; sinon nouvelle session (graine fournie ou tirée). */
export function parseForYouCursor(
  raw: string | null,
  seedParam: string | null,
): ForYouCursor {
  const m = /^fy:([A-Za-z0-9_-]{1,32}):(\d{1,5})$/.exec(raw ?? "");
  if (m) return { seed: m[1]!, offset: Number(m[2]) };
  const seed =
    seedParam && /^[A-Za-z0-9_-]{1,32}$/.test(seedParam)
      ? seedParam
      : Math.random().toString(36).slice(2, 10);
  return { seed, offset: 0 };
}

export function forYouCursor(seed: string, offset: number) {
  return `fy:${seed}:${offset}`;
}

export function isForYouCursor(raw: string | null) {
  return Boolean(raw?.startsWith("fy:"));
}

/** Hasard déterministe 0..1 pour (graine, article). */
function seededUnit(seed: string, id: string) {
  let h = 2166136261;
  const s = `${seed}:${id}`;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 10_000) / 10_000;
}

/** Vivier de candidats, sans doublon. */
export async function loadForYouPool(input: {
  base: object;
  near: GeoPoint | null;
  taste?: BuyerTaste | null;
}): Promise<PoolRow[]> {
  const { base, near, taste } = input;
  const topKeys = (map: Map<string, number> | undefined, n: number) =>
    map
      ? [...map.entries()]
          .filter(([, w]) => w >= 0.2)
          .sort((a, b) => b[1] - a[1])
          .slice(0, n)
          .map(([k]) => k)
      : [];
  const tasteCategories = topKeys(taste?.categories, 4).flatMap(categoryFilter);
  const tasteShops = topKeys(taste?.shopIds, 8);
  const tasteOr = [
    ...(tasteCategories.length ? [{ category: { in: tasteCategories } }] : []),
    ...(tasteShops.length ? [{ shopId: { in: tasteShops } }] : []),
  ];
  const promoWhere = {
    AND: [
      base,
      {
        OR: [
          { promoPercent: { gt: 0 } },
          { promoTier: { in: ["FORTE", "FLASH"] } },
        ],
      },
    ],
  };
  const lists = await Promise.all([
    sharedPool(base, [{ createdAt: "desc" }, { id: "desc" }], RECENT_POOL),
    near
      ? loadPoolRows(
          {
            AND: [
              base,
              {
                shop: {
                  lat: {
                    gte: near.lat - NEAR_BOX_DEG,
                    lte: near.lat + NEAR_BOX_DEG,
                  },
                  lng: {
                    gte: near.lng - NEAR_BOX_DEG,
                    lte: near.lng + NEAR_BOX_DEG,
                  },
                },
              },
            ],
          },
          [{ updatedAt: "desc" }, { id: "desc" }],
          NEAR_POOL,
        )
      : Promise.resolve([] as PoolProduct[]),
    sharedPool(
      base,
      [{ orders: { _count: "desc" } }, { id: "desc" }],
      BEST_SELLERS_POOL,
    ),
    sharedPool(promoWhere, [{ updatedAt: "desc" }, { id: "desc" }], PROMO_POOL),
    // Ce que l'acheteur aime : sans ça, ses catégories préférées peuvent
    // manquer du vivier (récents / promos d'autres rayons).
    tasteOr.length
      ? loadPoolRows(
          { AND: [base, { OR: tasteOr }] },
          [{ updatedAt: "desc" }, { id: "desc" }],
          TASTE_POOL,
        )
      : Promise.resolve([] as PoolProduct[]),
  ]);
  const byId = new Map<string, PoolProduct>();
  for (const list of lists) for (const row of list) byId.set(row.id, row);
  const products = [...byId.values()];
  const shops = await loadPoolShops([...new Set(products.map((row) => row.shopId))]);
  const shopById = new Map(shops.map((shop) => [shop.id, shop]));
  return products.flatMap((row) => {
    const shop = shopById.get(row.shopId);
    return shop ? [{ ...row, shop }] : [];
  });
}

/** Articles vus récemment par l'utilisateur (0..1 : 1 = vu à l'instant). */
export async function loadRecentlySeen(userId: string, now = Date.now()) {
  const rows = await withDbRetry(() =>
    prisma.productDwell.findMany({
      where: { userId, lastSeenAt: { gte: new Date(now - SEEN_WINDOW_MS) } },
      select: { productId: true, lastSeenAt: true },
      take: 600,
    }),
  );
  return new Map(
    rows.map((r) => [
      r.productId,
      1 - (now - r.lastSeenAt.getTime()) / SEEN_WINDOW_MS,
    ]),
  );
}

export type ForYouSignals = {
  seed: string;
  near: GeoPoint | null;
  boosted: Set<string>;
  followedShopIds: Set<string> | null;
  taste: BuyerTaste | null;
  cisBoost: Map<string, number> | null;
  seen: Map<string, number> | null;
};

const titleKey = (row: { title: string }) => row.title.trim().toLowerCase();

export function forYouScore(
  row: PoolRow,
  s: ForYouSignals,
  now: number,
  seenTitles?: Map<string, number>,
) {
  const base = feedRankScore(
    {
      id: row.id,
      shopId: row.shopId,
      title: row.title,
      category: row.category,
      createdAt: row.createdAt,
      images: row.images,
      likesCount: row._count.likes,
      commentsCount: row._count.comments,
      boosted: s.boosted.has(row.id),
      promoBoost: row.promoTier === "FLASH" || row.promoTier === "FORTE",
      shop: row.shop,
    },
    s.near,
    now,
    s.followedShopIds,
    s.taste,
    s.cisBoost?.get(row.id) ?? 0,
  );
  const sold = Math.log1p(row._count.orders) * 0.9;
  const promo =
    (row.promoPercent ?? 0) > 0 ||
    (row.compareAtCents != null && row.compareAtCents > row.priceCents)
      ? 1
      : 0;
  const verified = row.shop.owner?.sellerKyc?.status === "APPROVED" ? 0.8 : 0;
  // Déjà vu : fortement repoussé. Même article chez un autre vendeur (même
  // titre, mêmes photos) : repoussé aussi, sinon l'utilisateur le revoit.
  const seen = Math.max(
    (s.seen?.get(row.id) ?? 0) * 9,
    (seenTitles?.get(titleKey(row)) ?? 0) * 6,
  );
  // Boutique que l'acheteur aime, tout près de lui : on la met en avant.
  let likedNear = 0;
  const shopTaste = s.taste?.shopIds.get(row.shopId) ?? 0;
  if (shopTaste > 0 && s.near && row.shop.lat != null && row.shop.lng != null) {
    const km = haversineKm(s.near.lat, s.near.lng, row.shop.lat, row.shop.lng);
    if (km <= LIKED_NEAR_KM) likedNear = 2.2 * shopTaste * (1 - km / LIKED_NEAR_KM);
  }
  const jitter = seededUnit(s.seed, row.id) * JITTER;
  return base + sold + promo + verified + likedNear - seen + jitter;
}

/** Classe le vivier puis espace les boutiques. Renvoie les ids ordonnés. */
export function rankForYou(pool: PoolRow[], s: ForYouSignals) {
  const now = Date.now();
  const seenTitles = new Map<string, number>();
  if (s.seen?.size) {
    for (const row of pool) {
      const w = s.seen.get(row.id);
      if (w && w > (seenTitles.get(titleKey(row)) ?? 0)) {
        seenTitles.set(titleKey(row), w);
      }
    }
  }
  const scored = pool
    .map((row) => ({ row, score: forYouScore(row, s, now, seenTitles) }))
    .sort((a, b) => b.score - a.score || a.row.id.localeCompare(b.row.id));

  // Tirage pondéré (Efraimidis–Spirakis) de la tête : clé = u^(1/poids).
  const head = scored.slice(0, HEAD_WINDOW);
  const top = head[0]?.score ?? 0;
  const drawn = head
    .map((x) => {
      const weight = Math.exp((x.score - top) / HEAD_TEMPERATURE);
      const u = Math.max(1e-6, seededUnit(`${s.seed}:head`, x.row.id));
      return { ...x, key: Math.pow(u, 1 / weight) };
    })
    .sort((a, b) => b.key - a.key);
  const ordered = [...drawn, ...scored.slice(HEAD_WINDOW)];

  const out: string[] = [];
  const lastShops: string[] = [];
  const lastTitles: string[] = [];
  const rest = ordered.map((x) => x.row);
  while (rest.length) {
    const limit = Math.min(rest.length, SPREAD_LOOKAHEAD);
    let pick = -1;
    let fallback = -1;
    for (let i = 0; i < limit; i++) {
      const row = rest[i]!;
      if (lastShops.includes(row.shopId)) continue;
      if (fallback < 0) fallback = i;
      if (!lastTitles.includes(titleKey(row))) {
        pick = i;
        break;
      }
    }
    if (pick < 0) pick = fallback < 0 ? 0 : fallback;
    const [row] = rest.splice(pick, 1);
    out.push(row!.id);
    lastShops.push(row!.shopId);
    if (lastShops.length > SHOP_SPACING) lastShops.shift();
    lastTitles.push(titleKey(row!));
    if (lastTitles.length > TITLE_SPACING) lastTitles.shift();
  }
  return out;
}
