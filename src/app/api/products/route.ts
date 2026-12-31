import type { Prisma } from "@/generated/prisma/client";
import { loadBuyerTaste } from "@/lib/buyer-taste";
import { categoryFilter, storedCategory } from "@/lib/categories";
import { hasActiveCisConsent } from "@/lib/cis/consent";
import { isCisRankingEnabled } from "@/lib/cis/flags";
import { cisMatchScore, loadCisPreferenceBoost } from "@/lib/cis/profile";
import { getAppConfig } from "@/lib/content-source";
import {
    forYouCursor,
    isForYouCursor,
    clearFeedPools,
    loadForYouPool,
    loadRecentlySeen,
    parseForYouCursor,
    rankForYou,
} from "@/lib/feed-foryou";
import { sortByFeedRank } from "@/lib/feed-rank";
import { collectFollowingProductIds } from "@/lib/following-feed";
import {
    decodeTimeIdCursor,
    pageFromRows,
    parseListLimit,
    PUBLIC_PAGE_MAX,
    PUBLIC_PAGE_SIZE,
    timeIdCursorWhere,
} from "@/lib/list-cursor";
import { APP_CURRENCIES, parseCurrency } from "@/lib/money";
import { logStockChange } from "@/lib/stock-log";
import {
    clampSoundtrackStartMs,
    LOCAL_SOUNDTRACK_ID,
    normalizeMotions,
    SOUNDTRACK_START_MAX_MS,
} from "@/lib/montage";
import { prisma, PRISMA_FEATURES, withDbRetry } from "@/lib/prisma";
import { loadFavoriteInfo } from "@/lib/product-favorites";
import { applyProductMontage, montageInputSchema } from "@/lib/product-video/product.server";
import { syncProductVideoMix } from "@/lib/video-mix/jobs.server";
import { videoMixInputSchema } from "@/lib/video-mix/schema";
import { pickMeasures } from "@/lib/product-measures";
import { MEASURES_SELECT, measuresShape } from "@/lib/product-measures.server";
import { enforceApiSecurity, PUBLIC_CATALOG_HARD_MAX } from "@/lib/security";
import { getSession } from "@/lib/session";
import { expireDuePromos } from "@/lib/shiprewards/grant";
import { matchBoostZone } from "@/lib/boost/geo";
import { serveBoosts, type ServedBoost } from "@/lib/boost/serve";
import { resolveViewer } from "@/lib/boost/viewer";
import { requestClientIp } from "@/lib/auth-login-security";
import { assertCanManageShop, managedShopsWhere } from "@/lib/shop-access";
import { SOLD_ORDER_STATUS_FILTER, soldOrdersCount } from "@/lib/sold-orders";
import { isAllowedProductMediaUrl } from "@/lib/upload-file.server";
import { after, NextResponse } from "next/server";
import { z } from "zod";
import { closedShopMessage, isShopOpen, OPEN_SHOP, SHOP_CLOSED_CODE, TYPE_ACTIVE } from "@/lib/shop-open";
import {
  AttributesInputError,
  attributesErrorBody,
  productAttributesData,
} from "@/lib/product-attributes/attributes.server";
import { checkVariants, VariantInputError, variantsInputSchema, variantTotals } from "@/lib/variants/variants";
import { VARIANT_SELECT } from "@/lib/variants/variants.server";
import { checkOptionGroups, OptionInputError } from "@/lib/options/options";
import { assertNotMedicine, MedicineError } from "@/lib/health/medicine-guard";
import { OPTION_GROUPS_INCLUDE, optionGroupsCreate } from "@/lib/options/options.server";

type ZoneBoostRow = {
  productId: string;
  targetCity: string | null;
  targetCommune: string | null;
  targetQuartier: string | null;
  targetAvenue: string | null;
  targetCountry?: string | null;
  targetProvince?: string | null;
  targetLat?: number | null;
  targetLng?: number | null;
  targetRadiusKm?: number | null;
};

function isUnknownTargetCityError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return message.includes("Unknown field `targetCity`");
}

function nullableString(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function nullableNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** Zone du boost ↔ zone du visiteur (correspondance exacte, voir lib/boost/geo). */
function isBoostInViewerZone(
  boost: Partial<ZoneBoostRow>,
  viewer: {
    country?: string | null;
    province?: string | null;
    city?: string | null;
    commune?: string | null;
    quartier?: string | null;
    avenue?: string | null;
    lat?: number | null;
    lng?: number | null;
  },
) {
  return matchBoostZone(boost, viewer, { allowPartial: false, allowFallback: false }).ok;
}

async function loadActiveBoosts(productIds: string[]): Promise<ZoneBoostRow[]> {
  if (!productIds.length) return [];
  try {
    const rows = await withDbRetry(() =>
      prisma.shopBoost.findMany({
        where: {
          productId: { in: productIds },
          status: "ACTIVE",
          startsAt: { lte: new Date() },
          endsAt: { gt: new Date() },
        },
        select: PRISMA_FEATURES.shopBoostZoneTargeting
          ? {
              productId: true,
              targetCity: true,
              targetCommune: true,
              targetQuartier: true,
              targetAvenue: true,
              targetCountry: true,
              targetProvince: true,
              targetLat: true,
              targetLng: true,
              targetRadiusKm: true,
            }
          : { productId: true },
      }),
    );
    return rows.map((row) => {
      const record = row as Record<string, unknown>;
      return {
        productId: row.productId,
        targetCity: nullableString(record.targetCity),
        targetCommune: nullableString(record.targetCommune),
        targetQuartier: nullableString(record.targetQuartier),
        targetAvenue: nullableString(record.targetAvenue),
        targetCountry: nullableString(record.targetCountry),
        targetProvince: nullableString(record.targetProvince),
        targetLat: nullableNumber(record.targetLat),
        targetLng: nullableNumber(record.targetLng),
        targetRadiusKm: nullableNumber(record.targetRadiusKm),
      };
    });
  } catch (error) {
    if (!isUnknownTargetCityError(error)) throw error;
    // Dev fallback when Next runtime still serves an older generated Prisma client.
    const rows = await withDbRetry(() =>
      prisma.shopBoost.findMany({
        where: {
          productId: { in: productIds },
          endsAt: { gt: new Date() },
        },
        select: { productId: true },
      }),
    );
    return rows.map((row) => ({
      productId: row.productId,
      targetCity: null,
      targetCommune: null,
      targetQuartier: null,
      targetAvenue: null,
    }));
  }
}

const createSchema = z.object({
  shopId: z.string().min(1),
  title: z.string().min(2).max(120),
  description: z.string().max(2000).optional(),
  priceCents: z.number().int().min(100),
  currency: z.enum(APP_CURRENCIES).optional(),
  quantity: z.number().int().min(1).max(100_000).default(1),
  category: z.string().min(1),
  images: z.array(z.string().min(1)).max(12).default([]),
  colors: z.array(z.string().min(1).max(40)).max(12).default([]),
  sizes: z.array(z.string().min(1).max(20)).max(20).default([]),
  ...measuresShape,
  /** Caractéristiques selon la catégorie ; absentes (anciennes applications) : rien d'imposé. */
  attributes: z.record(z.string(), z.unknown()).optional(),
  /** Prix, stock et référence par couleur × taille : le stock et le prix « à partir de » en découlent. */
  variants: variantsInputSchema.optional(),
  /** Groupes d'options (accompagnements, suppléments…) ; absents = aucun. Vérifiés à part (messages clairs). */
  optionGroups: z.unknown().optional(),
  location: z.string().max(200).optional(),
  soundtrackId: z.string().min(1).optional().nullable(),
  soundtrackStartMs: z
    .number()
    .int()
    .min(0)
    .max(SOUNDTRACK_START_MAX_MS)
    .optional(),
  imageMotions: z.array(z.string().max(24)).max(12).optional(),
  /** Vidéo produit (modèle, durée, brouillon du rendu lancé au « Suivant »). */
  montage: montageInputSchema.optional().nullable(),
  /** Musique mixée dans la vidéo (articles « vidéo seulement »), en arrière-plan. */
  videoMix: videoMixInputSchema.optional().nullable(),
  status: z.enum(["DRAFT", "ACTIVE"]).default("DRAFT"),
});


/** Ce que le vendeur lit quand un champ est refusé à la création. */
const CREATE_FIELD_ERRORS: Record<string, string> = {
  shopId: "Choisissez le Business de l’article",
  title: "Le titre doit faire entre 2 et 120 caractères",
  description: "La description dépasse 2000 caractères",
  priceCents: "Le prix minimum est de 1",
  quantity: "La quantité doit être d’au moins 1",
  category: "Choisissez une catégorie",
};

export async function GET(req: Request) {
  try {
    void withDbRetry(() =>
      prisma.$transaction((tx) => expireDuePromos(tx)),
    ).catch(() => undefined);
    const session = await getSession();
    const { searchParams } = new URL(req.url);
    const category = searchParams.get("category");
    const q = searchParams.get("q");
    const shopId = searchParams.get("shopId");
    const mine = searchParams.get("mine") === "1";
    const following = searchParams.get("following") === "1";
    const deals = searchParams.get("deals") === "1";
    /** Produits aimés par l'utilisateur connecté (page « J'aime »). */
    const liked = searchParams.get("liked") === "1";
    /** Articles gardés en favori par l'utilisateur connecté (page « Favoris »). */
    const favorites = searchParams.get("favorites") === "1";
    const status = searchParams.get("status");
    const cursorRaw = searchParams.get("cursor");
    const nearLat = Number.parseFloat(searchParams.get("nearLat") ?? "");
    const nearLng = Number.parseFloat(searchParams.get("nearLng") ?? "");
    const nearCity = searchParams.get("nearCity");
    const nearCommune = searchParams.get("nearCommune");
    const nearQuartier = searchParams.get("nearQuartier");
    const nearAvenue = searchParams.get("nearAvenue");
    const near =
      Number.isFinite(nearLat) && Number.isFinite(nearLng)
        ? { lat: nearLat, lng: nearLng }
        : null;
    const nearZone = {
      country: searchParams.get("nearCountry"),
      province: searchParams.get("nearProvince"),
      city: nearCity,
      commune: nearCommune,
      quartier: nearQuartier,
      avenue: nearAvenue,
      lat: near?.lat ?? null,
      lng: near?.lng ?? null,
    };
    const isSearch = Boolean(q?.trim());
    const blocked = await enforceApiSecurity({
      request: req,
      bucket: isSearch ? "search" : "catalog",
      session,
      isSearch,
      hasCursor: Boolean(cursorRaw),
    });
    if (blocked) return blocked;
    const paginated = searchParams.has("limit") || Boolean(cursorRaw);
    // Catalogue public : jamais de dump sans pagination (anti-scraping).
    // Catalogue vendeur (owner / membre) : même fenêtre, jamais de take figé.
    const limit = mine
      ? parseListLimit(searchParams.get("limit"), PUBLIC_PAGE_MAX)
      : parseListLimit(
          searchParams.get("limit"),
          paginated ? PUBLIC_PAGE_SIZE : PUBLIC_CATALOG_HARD_MAX,
        );
    const cursor = decodeTimeIdCursor(cursorRaw);

    if (mine) {
      if (!session) {
        return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
      }
      const { where: shopWhere, isPlatform } = await managedShopsWhere(
        session.user.id,
        "catalog.read",
      );
      // Une seule fois par ouverture de liste, pas à chaque page de scroll.
      if (!isPlatform && !cursor) {
        await withDbRetry(() =>
          prisma.shop.updateMany({
            where: {
              ownerUserId: null,
              organization: {
                members: { some: { userId: session.user.id } },
              },
            },
            data: { ownerUserId: session.user.id },
          }),
        );
      }
      const scopeShop = { ...shopWhere, ...(shopId ? { id: shopId } : {}) };

      // Catalogue du profil (`filter=`) : filtre + tri côté serveur, page par
      // page — jamais tout le catalogue d'un coup, et des compteurs exacts.
      // Sans `filter` : comportement historique (tous statuts, plus récents).
      const filterRaw = searchParams.get("filter");
      const catalogFilter = (
        ["all", "active", "promo", "low", "out"] as const
      ).find((id) => id === filterRaw);
      const sortRaw = searchParams.get("sort");
      const catalogSort =
        (["recent", "likes", "priceAsc", "priceDesc"] as const).find(
          (id) => id === sortRaw,
        ) ?? "recent";
      const visibleWhere: Prisma.ProductWhereInput = {
        shop: scopeShop,
        status: { notIn: ["HIDDEN", "DRAFT"] },
      };
      const filterWhere = (
        id: "all" | "active" | "promo" | "low" | "out",
      ): Prisma.ProductWhereInput => {
        switch (id) {
          case "active":
            return { ...visibleWhere, status: "ACTIVE", quantity: { gt: 0 } };
          case "promo":
            return {
              ...visibleWhere,
              OR: [
                { promoPercent: { gt: 0 } },
                { compareAtCents: { not: null } },
              ],
            };
          case "low":
            return {
              ...visibleWhere,
              status: "ACTIVE",
              quantity: { gte: 1, lte: 3 },
            };
          case "out":
            return {
              ...visibleWhere,
              OR: [{ status: "SOLD" }, { quantity: { lte: 0 } }],
            };
          default:
            return visibleWhere;
        }
      };
      const baseWhere: Prisma.ProductWhereInput = catalogFilter
        ? filterWhere(catalogFilter)
        : {
            shop: scopeShop,
            ...(status
              ? { status: status as "ACTIVE" | "DRAFT" | "SOLD" | "HIDDEN" }
              : {}),
          };
      // Tri « Récents » : curseur temps/id. Autres tris : décalage `o:N`.
      const byRecent = catalogSort === "recent";
      const offset = (() => {
        const m = /^o:(\d+)$/.exec(cursorRaw ?? "");
        return m ? Math.min(Number(m[1]), 100_000) : 0;
      })();
      const orderBy: Prisma.ProductOrderByWithRelationInput[] =
        catalogSort === "likes"
          ? [{ likes: { _count: "desc" } }, { id: "desc" }]
          : catalogSort === "priceAsc"
            ? [{ priceCents: "asc" }, { id: "asc" }]
            : catalogSort === "priceDesc"
              ? [{ priceCents: "desc" }, { id: "desc" }]
              : [{ createdAt: "desc" }, { id: "desc" }];
      const firstPage = byRecent ? !cursor : offset === 0;

      const fetched = await withDbRetry(() =>
        prisma.product.findMany({
          where: {
            ...baseWhere,
            ...(byRecent && cursor ? timeIdCursorWhere(cursor) : {}),
          },
          select: {
            id: true,
            title: true,
            description: true,
            priceCents: true,
            currency: true,
            quantity: true,
            status: true,
            category: true,
            images: true,
            colors: true,
            sizes: true,
            ...MEASURES_SELECT,
            // Caractéristiques : modifiables depuis « Éditer » (app vendeur).
            attributes: true,
            attributesVersion: true,
            // Variantes : prix, stock et référence, modifiables depuis « Éditer ».
            ...(mine ? { variants: { select: VARIANT_SELECT, orderBy: { createdAt: "asc" as const } } } : {}),
            // Options (accompagnements, suppléments), modifiables depuis « Éditer ».
            ...(mine ? { optionGroups: OPTION_GROUPS_INCLUDE } : {}),
            // Suivi par lot : le stock se règle depuis l'écran des lots.
            ...(mine ? { lotTracking: true } : {}),
            location: true,
            createdAt: true,
            // Son attaché : modifiable depuis « Éditer » (app vendeur).
            soundtrackStartMs: true,
            imageMotions: true,
            // Vidéo produit : aperçu en direct et MP4 à partager.
            montage: true,
            montageVideoUrl: true,
            montageStatus: true,
            soundtrack: {
              select: { id: true, title: true, audioUrl: true, durationMs: true },
            },
            // Badges promo du catalogue vendeur (filtre « Promo »).
            compareAtCents: true,
            promoPercent: true,
            promoTier: true,
            // ShopCreator : le lien partagé porte le code du promoteur si > 0.
            creatorCommissionBps: true,
            shop: {
              select: {
                id: true,
                name: true,
                slug: true,
                logoUrl: true,
                ownerUserId: true,
              },
            },
            _count: {
              select: { orders: true, likes: true, comments: true },
            },
          },
          orderBy,
          ...(byRecent ? {} : { skip: offset }),
          take: limit + 1,
        }),
      );
      const sliced = pageFromRows(fetched, limit);
      const page = sliced.page;
      const nextCursor = byRecent
        ? sliced.nextCursor
        : fetched.length > limit
          ? `o:${offset + limit}`
          : null;
      const ownViewRows = page.length
        ? await withDbRetry(() =>
            prisma.productDwell.groupBy({
              by: ["productId"],
              where: { productId: { in: page.map((p) => p.id) } },
              _sum: { viewCount: true },
            }),
          )
        : [];
      const ownViews = new Map(
        ownViewRows.map((row) => [row.productId, row._sum.viewCount ?? 0]),
      );
      // 1re page seulement : totaux exacts du profil (tout le catalogue
      // visible, pas seulement la page chargée) + compteurs par filtre.
      const totals = firstPage
        ? await withDbRetry(() =>
            Promise.all([
              prisma.productLike.count({ where: { product: visibleWhere } }),
              prisma.shop.count({ where: scopeShop }),
              prisma.shopFollow.count({ where: { shop: scopeShop } }),
              catalogFilter
                ? Promise.all(
                    (["all", "active", "promo", "low", "out"] as const).map(
                      (id) => prisma.product.count({ where: filterWhere(id) }),
                    ),
                  )
                : Promise.resolve(null),
            ]),
          )
        : null;
      const soldRows = page.length
        ? await withDbRetry(() =>
            prisma.order.groupBy({
              by: ["productId"],
              where: {
                productId: { in: page.map((p) => p.id) },
                status: SOLD_ORDER_STATUS_FILTER,
              },
              _count: { _all: true },
            }),
          )
        : [];
      const soldMap = new Map(
        soldRows.map((row) => [row.productId, row._count._all]),
      );
      return NextResponse.json({
        products: page.map(({ _count, ...rest }) => ({
          ...rest,
          ordersCount: _count.orders,
          soldCount: soldMap.get(rest.id) ?? 0,
          likesCount: _count.likes,
          commentsCount: _count.comments,
          viewsCount: ownViews.get(rest.id) ?? 0,
          canDelete: _count.orders === 0,
          likedByMe: false,
        })),
        ...(totals
          ? {
              likesTotal: totals[0],
              stats: {
                likes: totals[0],
                shops: totals[1],
                followers: totals[2],
              },
              ...(totals[3]
                ? {
                    counts: {
                      all: totals[3][0],
                      active: totals[3][1],
                      promo: totals[3][2],
                      low: totals[3][3],
                      out: totals[3][4],
                    },
                  }
                : {}),
            }
          : {}),
        nextCursor,
      });
    }

    let followingWhere: object | null = null;
    let recency = new Map<string, number>();
    let followedShopIds: string[] = [];
    if (following) {
      if (!session) {
        return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
      }
      const collected = await collectFollowingProductIds(session.user.id);
      recency = collected.recency;
      followedShopIds = collected.shopIds;
      if (collected.shopIds.length === 0 && collected.productIds.length === 0) {
        return NextResponse.json({ products: [], nextCursor: null });
      }
      const or: object[] = [];
      if (collected.shopIds.length) {
        or.push({
          shopId: { in: collected.shopIds },
          status: "ACTIVE",
          wantedRequestId: null,
        });
      }
      if (collected.productIds.length) {
        or.push({
          id: { in: collected.productIds },
          status: { in: ["ACTIVE", "SOLD"] },
          wantedRequestId: null,
        });
      }
      followingWhere = { OR: or };
    }

    const searching = Boolean(q);
    const and: Record<string, unknown>[] = [];
    if (followingWhere) {
      and.push(followingWhere as Record<string, unknown>);
      if (!searching) and.push({ quantity: { gt: 0 } });
    } else if (searching) {
      and.push({
        status: { in: ["ACTIVE", "SOLD"] },
        wantedRequestId: null,
      });
    } else {
      and.push({
        status: (status ?? "ACTIVE") as "ACTIVE" | "DRAFT" | "SOLD" | "HIDDEN",
        wantedRequestId: null,
      });
      if ((status ?? "ACTIVE") === "ACTIVE") {
        and.push({ quantity: { gt: 0 } });
      }
    }
    if (deals) {
      and.push({ promoTier: { in: ["FORTE", "FLASH"] } });
    }
    if (category) and.push({ category: { in: categoryFilter(category) } });
    if (shopId && !following) and.push({ shopId });
    and.push({ shop: OPEN_SHOP });
    if (liked) {
      if (!session) {
        return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
      }
      and.push({ likes: { some: { userId: session.user.id } } });
    }
    if (favorites) {
      if (!session) {
        return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
      }
      and.push({ favorites: { some: { userId: session.user.id } } });
    }
    if (q) {
      and.push({
        OR: [
          { title: { contains: q, mode: "insensitive" } },
          { description: { contains: q, mode: "insensitive" } },
        ],
      });
    }
    // Pour toi (sans filtre) : classement sur un vivier large, voir feed-foryou.
    const forYou =
      !following &&
      !liked &&
      !favorites &&
      !searching &&
      !shopId &&
      !deals &&
      (status ?? "ACTIVE") === "ACTIVE" &&
      paginated &&
      (!cursorRaw || isForYouCursor(cursorRaw));
    const forYouBase = and.length === 1 ? and[0]! : { AND: [...and] };
    if (cursor && !forYou) and.push(timeIdCursorWhere(cursor));

    const feedInclude = {
      shop: {
        select: {
          id: true,
          name: true,
          slug: true,
          logoUrl: true,
          ownerUserId: true,
          lat: true,
          lng: true,
          // L'app le garde pour sa phrase de chargement de la boutique.
          businessType: { select: { id: true, label: true } },
          _count: { select: { followers: true } },
        },
      },
      _count: {
        select: {
          likes: true,
          comments: true,
          shares: true,
          orders: soldOrdersCount,
        },
      },
      soundtrack: {
        select: {
          id: true,
          title: true,
          audioUrl: true,
          durationMs: true,
        },
      },
    };

    // Produits déjà vus sur cet appareil (envoyés par l'app, même invité).
    const skipIds = (searchParams.get("skip") ?? "")
      .split(",")
      .filter((id) => /^[A-Za-z0-9_-]{1,40}$/.test(id))
      .slice(0, 100);
    let products: Awaited<ReturnType<typeof loadFeedProducts>>;
    let nextCursor: string | null;
    let taste: Awaited<ReturnType<typeof loadBuyerTaste>> | null = null;
    function loadFeedProducts(where: object, take: number) {
      return withDbRetry(() =>
        prisma.product.findMany({
          where: where as never,
          include: feedInclude,
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          take,
        }),
      );
    }
    if (forYou) {
      const fy = parseForYouCursor(cursorRaw, searchParams.get("seed"));
      // Goûts d'abord : ils élargissent le vivier (catégories / boutiques aimées).
      taste = session
        ? await loadBuyerTaste(session.user.id).catch(() => null)
        : null;
      const pool = await loadForYouPool({ base: forYouBase, near, taste });
      const poolIds = pool.map((p) => p.id);
      const [poolBoosts, follows, seen, cisBoost] = await Promise.all([
        loadActiveBoosts(poolIds),
        session
          ? withDbRetry(() =>
              prisma.shopFollow.findMany({
                where: { userId: session.user.id },
                select: { shopId: true },
              }),
            )
          : Promise.resolve([]),
        session
          ? loadRecentlySeen(session.user.id).catch(() => null)
          : Promise.resolve(null),
        (async () => {
          if (!session) return null;
          try {
            const [rankingOn, consented] = await Promise.all([
              isCisRankingEnabled(),
              hasActiveCisConsent(session.user.id),
            ]);
            if (!rankingOn || !consented) return null;
            const prefs = await loadCisPreferenceBoost(session.user.id);
            const map = new Map<string, number>();
            for (const p of pool) {
              const { score } = cisMatchScore(
                { category: p.category, shopId: p.shopId },
                prefs,
              );
              if (score > 0) map.set(p.id, score);
            }
            return map;
          } catch (error) {
            console.error("[products] CIS ranking skipped", error);
            return null;
          }
        })(),
      ]);
      const ranked = rankForYou(pool, {
        seed: fy.seed,
        near,
        boosted: new Set(
          poolBoosts
            .filter((b) => isBoostInViewerZone(b, nearZone))
            .map((b) => b.productId),
        ),
        followedShopIds: new Set(follows.map((f) => f.shopId)),
        taste,
        cisBoost,
        seen: skipIds.length
          ? new Map([
              ...(seen ?? new Map<string, number>()),
              ...skipIds.map((id) => [id, 1] as [string, number]),
            ])
          : seen,
      });
      const pageIds = ranked.slice(fy.offset, fy.offset + limit);
      const rows = pageIds.length
        ? // Les filtres sont revérifiés : le vivier peut dater d'une minute.
          await loadFeedProducts({ AND: [forYouBase, { id: { in: pageIds } }] }, pageIds.length)
        : [];
      const byId = new Map(rows.map((p) => [p.id, p]));
      products = pageIds
        .map((pid) => byId.get(pid))
        .filter((p): p is (typeof rows)[number] => Boolean(p));
      const nextOffset = fy.offset + limit;
      nextCursor =
        nextOffset < ranked.length ? forYouCursor(fy.seed, nextOffset) : null;
    } else {
      const fetched = await loadFeedProducts(
        and.length === 1 ? and[0]! : { AND: and },
        limit + 1,
      );
      const sliced = pageFromRows(fetched, limit);
      products = sliced.page;
      nextCursor = sliced.nextCursor;
    }

    // Déjà lus pour « Pour toi ».
    if (!taste && session && !following && !mine) taste = await loadBuyerTaste(session.user.id);

    const activeBoosts = await loadActiveBoosts(products.map((p) => p.id));
    const boostedIds = new Set(
      activeBoosts
        .filter((b) => isBoostInViewerZone(b, nearZone))
        .map((b) => b.productId),
    );

    if (!following && !forYou) {
      let followedShopIds: Set<string> | null = null;
      if (session) {
        const follows = await withDbRetry(() =>
          prisma.shopFollow.findMany({
            where: { userId: session.user.id },
            select: { shopId: true },
          }),
        );
        followedShopIds = new Set(follows.map((f) => f.shopId));
      }

      let cisBoostByProductId: Map<string, number> | null = null;
      if (session && !mine) {
        try {
          const [rankingOn, consented] = await Promise.all([
            isCisRankingEnabled(),
            hasActiveCisConsent(session.user.id),
          ]);
          if (rankingOn && consented) {
            const prefs = await loadCisPreferenceBoost(session.user.id);
            cisBoostByProductId = new Map();
            for (const p of products) {
              const { score } = cisMatchScore(
                { category: p.category, shopId: p.shopId },
                prefs,
              );
              if (score > 0) cisBoostByProductId.set(p.id, score);
            }
          }
        } catch (error) {
          // CIS ne doit jamais casser le fil Pour toi.
          console.error("[products] CIS ranking skipped", error);
          cisBoostByProductId = null;
        }
      }

      products = sortByFeedRank(
        products.map((p) => ({
          ...p,
          shopId: p.shopId,
          title: p.title,
          category: p.category,
          likesCount: p._count.likes,
          commentsCount: p._count.comments,
          boosted: boostedIds.has(p.id),
          promoBoost: p.promoTier === "FLASH" || p.promoTier === "FORTE",
        })),
        near,
        followedShopIds,
        taste,
        cisBoostByProductId,
      );
    }

    // ShipBoost : moteur de diffusion (zone, pacing, historique du visiteur,
    // réapparition après 5–10 contenus, plafonds). Rien n'est compté comme
    // impression ici : seulement des opportunités, l'impression visible arrive
    // par /api/boost/track avec le jeton signé.
    const sponsoredIds = new Set<string>();
    const boostByRow = new Map<string, ServedBoost>();
    if (
      !following &&
      !liked &&
      !favorites &&
      !searching &&
      !shopId &&
      !deals &&
      (status ?? "ACTIVE") === "ACTIVE" &&
      products.length >= 3
    ) {
      try {
        const identity = resolveViewer(
          req.headers,
          session?.user.id ?? null,
          requestClientIp({ request: req }),
        );
        // Sans position : pays déclaré au profil (jamais de coordonnées).
        let zone = nearZone;
        if (!nearCity && !near && session) {
          const declared = await withDbRetry(() =>
            prisma.user.findUnique({
              where: { id: session.user.id },
              select: { countryCode: true },
            }),
          ).catch(() => null);
          if (declared?.countryCode) zone = { ...nearZone, country: declared.countryCode };
        }
        const served = await serveBoosts({
          identity,
          zone,
          organic: products.map((p) => ({
            id: p.id,
            shopId: p.shopId,
            category: p.category ?? null,
          })),
          category,
          tasteCategories: taste ? new Set([...taste.categories.keys()].flatMap(categoryFilter)) : undefined,
        });
        const injectIds = served.inject.map((b) => b.productId);
        const extra = injectIds.length
          ? await withDbRetry(() =>
              prisma.product.findMany({
                where: {
                  id: { in: injectIds },
                  status: "ACTIVE",
                  shop: OPEN_SHOP,
                  quantity: { gt: 0 },
                  wantedRequestId: null,
                },
                include: feedInclude,
              }),
            )
          : [];
        const byId = new Map(extra.map((p) => [p.id, p]));
        // Pas de doublon visuel : même titre déjà sur la page → ignoré.
        const pageTitles = new Set(
          products.map((p) => p.title.trim().toLowerCase()),
        );
        const merged: Array<(typeof products)[number] & { __row?: string }> = [
          ...products,
        ];
        for (const slot of served.inject) {
          const p = byId.get(slot.productId);
          if (!p || pageTitles.has(p.title.trim().toLowerCase())) continue;
          merged.splice(Math.min(merged.length, slot.index ?? merged.length), 0, {
            ...p,
            __row: slot.rowKey,
          });
          sponsoredIds.add(p.id);
          boostByRow.set(slot.rowKey, slot);
        }
        for (const slot of served.labelled) {
          sponsoredIds.add(slot.productId);
          boostByRow.set(slot.rowKey, slot);
        }
        products = merged;
        after(() =>
          served.persist().catch((error) =>
            console.error("[products] boost persist", error instanceof Error ? error.message : error),
          ),
        );
      } catch (error) {
        // Le sponsoring ne doit jamais casser le fil.
        console.error("[products] sponsored injection skipped", error);
      }
    }

    if (following) {
      const followed = new Set(followedShopIds);
      products = [...products].sort((a, b) => {
        const aNew = followed.has(a.shopId) && a.status === "ACTIVE";
        const bNew = followed.has(b.shopId) && b.status === "ACTIVE";
        if (aNew !== bNew) return aNew ? -1 : 1;
        if (aNew && bNew) {
          return b.createdAt.getTime() - a.createdAt.getTime();
        }
        const ra = recency.get(a.id) ?? a.createdAt.getTime();
        const rb = recency.get(b.id) ?? b.createdAt.getTime();
        return rb - ra;
      });
    }

    let likedIds = new Set<string>();
    let followedIds = new Set<string>();
    if (session && products.length) {
      const shopIds = [...new Set(products.map((p) => p.shopId))];
      const [likes, follows] = await Promise.all([
        withDbRetry(() =>
          prisma.productLike.findMany({
            where: {
              userId: session.user.id,
              productId: { in: products.map((p) => p.id) },
            },
            select: { productId: true },
          }),
        ),
        withDbRetry(() =>
          prisma.shopFollow.findMany({
            where: {
              userId: session.user.id,
              shopId: { in: shopIds },
            },
            select: { shopId: true },
          }),
        ),
      ]);
      likedIds = new Set(likes.map((l) => l.productId));
      followedIds = new Set(follows.map((f) => f.shopId));
    }

    const favoriteInfo = await loadFavoriteInfo(
      session?.user.id,
      products.map((p) => p.id),
    );

    const viewRows = products.length
      ? await withDbRetry(() =>
          prisma.productDwell.groupBy({
            by: ["productId"],
            where: { productId: { in: products.map((p) => p.id) } },
            _sum: { viewCount: true },
          }),
        )
      : [];
    const viewsMap = new Map(
      viewRows.map((row) => [row.productId, row._sum.viewCount ?? 0]),
    );

    const mapped = products.map((p) => {
      const { _count, __row, ...rest } = p as typeof p & { __row?: string };
      const { _count: shopCount, ...shopRest } = p.shop;
      // Jeton de placement signé (suivi des impressions visibles) ; rowKey
      // distingue un même article revenu plus loin dans le fil.
      const rowKey = __row ?? p.id;
      const slot = boostByRow.get(rowKey);
      return {
        ...rest,
        likesCount: _count.likes,
        commentsCount: _count.comments,
        sharesCount: _count.shares,
        soldCount: _count.orders,
        viewsCount: viewsMap.get(p.id) ?? 0,
        likedByMe: likedIds.has(p.id),
        favoritedByMe: favoriteInfo.mine.has(p.id),
        favoritesCount: favoriteInfo.counts.get(p.id) ?? 0,
        sponsored: sponsoredIds.has(p.id) || boostedIds.has(p.id),
        ...(slot
          ? {
              rowKey,
              boost: {
                id: slot.boostId,
                token: slot.token,
                minMs: slot.minMs,
                minRatioPct: slot.minRatioPct,
              },
            }
          : {}),
        shop: {
          ...shopRest,
          followersCount: shopCount.followers,
          followedByMe: followedIds.has(p.shop.id),
        },
      };
    });

    return NextResponse.json({
      products: mapped,
      nextCursor,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Erreur produits";
    console.error("[api/products]", message);
    return NextResponse.json({ error: message, products: [] }, { status: 500 });
  }
}

export async function POST(req: Request) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }

  try {
    const body = createSchema.parse(await req.json());
    // Médicaments : refusés tant que seule la parapharmacie est autorisée.
    assertNotMedicine(body.title, body.description);
    const shop = await prisma.shop.findUnique({
      where: { id: body.shopId },
      include: { city: { select: { name: true } }, businessType: TYPE_ACTIVE },
    });
    if (!shop) {
      return NextResponse.json(
        { error: "Business introuvable" },
        { status: 404 },
      );
    }

    const access = await assertCanManageShop(session.user.id, shop.id, "catalog.write");
    if (!access.ok) {
      return NextResponse.json({ error: "Accès refusé" }, { status: 403 });
    }
    if (!isShopOpen(shop)) {
      console.warn("[products] création refusée : Business fermé", shop.id);
      return NextResponse.json(
        { error: closedShopMessage(shop), code: SHOP_CLOSED_CODE },
        { status: 409 },
      );
    }

    const cfg = await getAppConfig();
    const images = body.images
      .map((u) => u.trim())
      .filter(Boolean)
      .slice(0, cfg.maxImages);
    if (images.some((url) => !isAllowedProductMediaUrl(url))) {
      return NextResponse.json(
        { error: "Média invalide: utilisez des fichiers uploadés" },
        { status: 400 },
      );
    }

    let soundtrackStartMs = body.soundtrackStartMs ?? 0;
    const soundtrackId = body.soundtrackId ?? null;
    if (soundtrackId === LOCAL_SOUNDTRACK_ID) {
      return NextResponse.json(
        { error: "Importez le son avant de publier" },
        { status: 400 },
      );
    }
    if (soundtrackId) {
      let track = await withDbRetry(() =>
        prisma.soundtrack.findUnique({
          where: { id: soundtrackId! },
          select: { durationMs: true },
        }),
      );
      if (!track) {
        const catalog = cfg.catalogTracks.find(
          (row) => row.id === soundtrackId,
        );
        if (catalog) {
          await withDbRetry(() =>
            prisma.soundtrack.upsert({
              where: { id: catalog.id },
              create: {
                id: catalog.id,
                title: catalog.title,
                artist: catalog.artist,
                mood: catalog.mood,
                durationMs: catalog.durationMs || cfg.clipMs,
                audioUrl: catalog.audioUrl,
                isActive: true,
              },
              update: { audioUrl: catalog.audioUrl },
            }),
          );
          track = { durationMs: catalog.durationMs || cfg.clipMs };
        }
      }
      if (!track) {
        return NextResponse.json(
          { error: "Musique introuvable" },
          { status: 400 },
        );
      }
      soundtrackStartMs = clampSoundtrackStartMs(
        soundtrackStartMs,
        track.durationMs,
        cfg.clipMs,
      );
    } else {
      soundtrackStartMs = 0;
    }

    const category = storedCategory(body.category, body.title);
    const attributeData = await productAttributesData(category, body.attributes);
    const variantRows = checkVariants({ colors: body.colors, sizes: body.sizes }, body.variants ?? []);
    const variantStock = variantRows.length ? variantTotals(variantRows) : null;
    if (variantStock && variantStock.quantity <= 0) {
      throw new VariantInputError("Mets du stock sur au moins une variante", "VARIANT_STOCK");
    }
    const optionRows = body.optionGroups !== undefined ? checkOptionGroups(body.optionGroups) : [];

    const product = await prisma.$transaction(async (tx) => {
      const created = await tx.product.create({
        data: {
          shopId: body.shopId,
          title: body.title,
          description: body.description,
          priceCents: variantStock?.priceCents ?? body.priceCents,
          currency: body.currency ?? parseCurrency(shop.currency),
          quantity: variantStock?.quantity ?? body.quantity,
          ...(variantRows.length ? { variants: { create: variantRows } } : {}),
          ...(optionRows.length ? { optionGroups: optionGroupsCreate(optionRows) } : {}),
          category,
          ...attributeData,
          images: images.length
            ? images
            : [
                `https://picsum.photos/seed/${encodeURIComponent(body.title)}/800/1000`,
              ],
          colors: body.colors,
          sizes: body.sizes,
          ...pickMeasures(body),
          location:
            body.location?.trim() ||
            [shop.commune, shop.city?.name].filter(Boolean).join(", ") ||
            null,
          soundtrackId,
          soundtrackStartMs,
          imageMotions: normalizeMotions(
            images.length,
            body.imageMotions,
            cfg.maxImages,
          ),
          status: body.status,
        },
        include: { shop: true },
      });
      await tx.productPriceHistory.create({
        data: {
          productId: created.id,
          shopId: created.shopId,
          priceCents: created.priceCents,
        },
      });
      await logStockChange(tx, {
        shopId: created.shopId,
        productId: created.id,
        delta: created.quantity,
        actorUserId: session.user.id,
        note: "Article ajouté",
      });
      return created;
    });
    clearFeedPools();

    // Vidéo produit : la recette et le MP4 suivent l'article (jamais bloquant).
    const video = body.montage
      ? await applyProductMontage({
          userId: session.user.id,
          product,
          shopName: shop.name,
          montage: body.montage,
        })
      : null;

    // Musique mixée dans la vidéo : file d'attente, jamais bloquant. Le
    // mixage fait d'avance au « Suivant » (brouillon) est repris s'il correspond.
    const { draftKey: mixDraftKey, ...mixSettings } = body.videoMix ?? {};
    const videoMixes = body.videoMix
      ? await syncProductVideoMix({
          userId: session.user.id,
          productId: product.id,
          settings: mixSettings,
          draftKey: mixDraftKey ?? null,
        }).catch((error) => {
          console.error("[products] mixage non lancé", error);
          return [];
        })
      : [];
    // Version finale déjà prête : l'article la montre dès la réponse.
    const mixedImages = videoMixes.some((mix) => mix.status === "DONE")
      ? (
          await prisma.product.findUnique({
            where: { id: product.id },
            select: { images: true },
          })
        )?.images
      : undefined;
    const montageReady =
      video?.montageJob.status === "DONE" && video.montageJob.outputUrl;

    return NextResponse.json(
      {
        product: {
          ...product,
          ...(mixedImages ? { images: mixedImages } : {}),
          ...(video
            ? {
                montage: video.montage,
                montageStatus: montageReady ? "READY" : "QUEUED",
                ...(montageReady
                  ? { montageVideoUrl: video.montageJob.outputUrl }
                  : {}),
              }
            : {}),
        },
        montageJob: video?.montageJob ?? null,
        videoMixes,
      },
      { status: 201 },
    );
  } catch (error) {
    if (error instanceof MedicineError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    }
    if (error instanceof AttributesInputError) {
      console.warn("[products] création refusée :", error.message);
      return NextResponse.json(attributesErrorBody(error), { status: error.status });
    }
    if (error instanceof VariantInputError || error instanceof OptionInputError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    }
    const message =
      error instanceof z.ZodError
        ? (CREATE_FIELD_ERRORS[String(error.issues[0]?.path[0])] ?? "Vérifiez les informations de l’article")
        : error instanceof Error
          ? error.message
          : "Erreur produit";
    console.warn("[products] création refusée :", message);
    return NextResponse.json({ error: message }, { status: 400 });
  }
}

const bulkSchema = z.object({
  action: z.enum(["activate_products", "hide_products"]),
  productIds: z.array(z.string().min(1)).min(1).max(200),
});

/** Vendeur : republier / archiver 1..N de ses produits. */
export async function PATCH(req: Request) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }

  try {
    const body = bulkSchema.parse(await req.json());
    const nextStatus = body.action === "hide_products" ? "HIDDEN" : "ACTIVE";

    const { where: shopWhere, isPlatform } = await managedShopsWhere(session.user.id, "catalog.write");
    if (nextStatus === "ACTIVE") {
      const closed = await withDbRetry(() =>
        prisma.product.findFirst({
          where: {
            id: { in: body.productIds },
            shop: {
              OR: [{ isActive: false }, { businessType: { isActive: false } }],
              ...(isPlatform ? {} : { ownerUserId: session.user.id }),
            },
          },
          select: { shop: { select: { suspendedAt: true, verification: true, businessType: TYPE_ACTIVE } } },
        }),
      );
      if (closed) {
        return NextResponse.json(
          { error: closedShopMessage(closed.shop), code: SHOP_CLOSED_CODE },
          { status: 409 },
        );
      }
    }
    const result = await withDbRetry(() =>
      prisma.product.updateMany({
        where: {
          id: { in: body.productIds },
          shop: shopWhere,
          ...(body.action === "hide_products"
            ? { status: "ACTIVE" as const }
            : {}),
        },
        data: { status: nextStatus },
      }),
    );

    return NextResponse.json({
      ok: true,
      updated: result.count,
      requested: body.productIds.length,
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Action impossible";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
