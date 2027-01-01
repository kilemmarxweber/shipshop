/**
 * Annuaire des Business (phase 7) : recherche en base.
 *
 * Un Business apparaît s'il est ouvert au public (actif, non suspendu, pas un
 * stand d'occasion) et a au moins un article en vente. Les filtres de lieu,
 * de type et de catégorie se font en base ; la distance, l'ouverture à cette
 * heure et la popularité se calculent ensuite sur au plus `CANDIDATES_MAX`
 * Business, puis la page est découpée.
 */
import type { Prisma } from "@/generated/prisma/client";
import { categoryFilter } from "@/lib/categories";
import { mediaCoverUrl } from "@/lib/media";
import { DEFAULT_FX } from "@/lib/money";
import { prisma, withDbRetry } from "@/lib/prisma";
import { haversineKm } from "@/lib/shipping";
import { OPEN_SHOP } from "@/lib/shop-open";
import {
  entryOfType,
  isOpenAt,
  MARKET_ENTRIES,
  shopTimeZone,
  typesOfEntry,
  type DirectoryQuery,
  type MarketEntryId,
} from "./directory";

/** Business examinés au plus par recherche (tri et filtres calculés). */
export const CANDIDATES_MAX = 600;
/** Ventes comptées pour la popularité. */
const POPULAR_DAYS = 90;
/** Photos d'articles montrées par carte. */
const PREVIEWS = 3;

type TypeRow = { id: string; sector: string; label: string; icon: string };

let typesCache: { at: number; rows: TypeRow[] } | null = null;
async function businessTypes() {
  if (typesCache && Date.now() - typesCache.at < 5 * 60_000) return typesCache.rows;
  const rows = await withDbRetry(() =>
    prisma.businessType.findMany({ select: { id: true, sector: true, label: true, icon: true } }),
  );
  typesCache = { at: Date.now(), rows };
  return rows;
}

let deliveryCache: { at: number; ids: string[] } | null = null;
/** Villes où la livraison est ouverte (zones actives). */
async function deliveryCityIds() {
  if (deliveryCache && Date.now() - deliveryCache.at < 5 * 60_000) return deliveryCache.ids;
  const rows = await withDbRetry(() =>
    prisma.deliveryZone.groupBy({ by: ["cityId"], where: { isActive: true } }),
  );
  deliveryCache = { at: Date.now(), ids: rows.map((row) => row.cityId) };
  return deliveryCache.ids;
}

/** Après un changement de zones ou de types (tests, administration). */
export function resetDirectoryCaches() {
  typesCache = null;
  deliveryCache = null;
}

const contains = (value: string) => ({ contains: value, mode: "insensitive" as const });

/** Articles qui comptent : en vente, dans la catégorie et la fourchette de prix demandées. */
function productWhere(query: DirectoryQuery): Prisma.ProductWhereInput {
  const price = (min?: number, max?: number) => ({
    ...(min !== undefined ? { gte: min } : {}),
    ...(max !== undefined ? { lte: max } : {}),
  });
  const priced = query.minPrice !== undefined || query.maxPrice !== undefined;
  const rate = DEFAULT_FX.cdfPerUsd;
  return {
    status: "ACTIVE",
    ...(query.category ? { category: { in: categoryFilter(query.category) } } : {}),
    ...(priced
      ? {
          OR: [
            { currency: { not: "CDF" }, priceCents: price(query.minPrice, query.maxPrice) },
            // Prix en francs : comparé au taux par défaut.
            {
              currency: "CDF",
              priceCents: price(
                query.minPrice !== undefined ? query.minPrice * rate : undefined,
                query.maxPrice !== undefined ? query.maxPrice * rate : undefined,
              ),
            },
          ],
        }
      : {}),
  };
}

/** Filtres en base. `skipKind` : sans entrée, type ni secteur (compteurs par entrée). */
async function shopWhere(query: DirectoryQuery, { skipKind = false } = {}): Promise<Prisma.ShopWhereInput> {
  const and: Prisma.ShopWhereInput[] = [
    // Règle commune des listes publiques : elle masque aussi les Business d'un
    // type désactivé par l'équipe.
    OPEN_SHOP,
    { isOccasionStall: false, suspendedAt: null },
    { products: { some: productWhere(query) } },
  ];
  if (!skipKind) {
    if (query.entry) {
      const { ids, untyped } = typesOfEntry(query.entry, await businessTypes());
      and.push({ OR: [{ businessTypeId: { in: ids } }, ...(untyped ? [{ businessTypeId: null }] : [])] });
    }
    if (query.type) and.push({ businessTypeId: query.type });
    if (query.sector) {
      and.push(
        query.sector === "COMMERCE"
          ? { OR: [{ businessType: { sector: "COMMERCE" } }, { businessTypeId: null }] }
          : { businessType: { sector: query.sector } },
      );
    }
  }
  if (query.city) and.push({ cityId: query.city });
  if (query.commune) and.push({ commune: { equals: query.commune, mode: "insensitive" } });
  if (query.quartier) and.push({ quartier: contains(query.quartier) });
  if (query.q) {
    and.push({
      OR: [
        { name: contains(query.q) },
        { description: contains(query.q) },
        { businessType: { label: contains(query.q) } },
        { mainCategories: { has: query.q } },
      ],
    });
  }
  if (query.delivery) and.push({ cityId: { in: await deliveryCityIds() } });
  if (query.near && query.radiusKm) {
    // Boîte autour du point (~111 km par degré), affinée ensuite par la distance.
    const dLat = query.radiusKm / 111;
    const dLng = query.radiusKm / (111 * Math.max(0.2, Math.cos((query.near.lat * Math.PI) / 180)));
    and.push({
      lat: { gte: query.near.lat - dLat, lte: query.near.lat + dLat },
      lng: { gte: query.near.lng - dLng, lte: query.near.lng + dLng },
    });
  }
  return { AND: and };
}

const CANDIDATE_SELECT = {
  id: true,
  lat: true,
  lng: true,
  cityId: true,
  businessTypeId: true,
  alwaysOpen: true,
  hoursStart: true,
  hoursEnd: true,
  workDays: true,
  createdAt: true,
  city: { select: { countryIso: true, provinceId: true, country: { select: { timezone: true } } } },
} satisfies Prisma.ShopSelect;

type Candidate = Prisma.ShopGetPayload<{ select: typeof CANDIDATE_SELECT }>;

/** Popularité : ventes des 90 derniers jours et abonnés (un abonné compte comme 3 ventes). */
async function popularity(ids: string[], now: Date) {
  if (!ids.length) return new Map<string, number>();
  const since = new Date(now.getTime() - POPULAR_DAYS * 86_400_000);
  const [sales, follows] = await Promise.all([
    withDbRetry(() =>
      prisma.order.groupBy({ by: ["shopId"], where: { shopId: { in: ids }, createdAt: { gte: since } }, _count: true }),
    ),
    withDbRetry(() => prisma.shopFollow.groupBy({ by: ["shopId"], where: { shopId: { in: ids } }, _count: true })),
  ]);
  const score = new Map<string, number>();
  for (const row of sales) score.set(row.shopId, (score.get(row.shopId) ?? 0) + row._count);
  for (const row of follows) score.set(row.shopId, (score.get(row.shopId) ?? 0) + row._count * 3);
  return score;
}

/** Photos et prix de départ des articles en vente de chaque Business de la page. */
async function showcase(ids: string[], query: DirectoryQuery) {
  if (!ids.length) return new Map<string, { previews: { productId: string; image: string }[]; fromUsdCents: number | null }>();
  const where = productWhere(query);
  const [rows, prices] = await Promise.all([
    withDbRetry(() =>
      prisma.product.findMany({
        where: { ...where, shopId: { in: ids } },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        select: { id: true, shopId: true, images: true },
        take: ids.length * 12,
      }),
    ),
    withDbRetry(() =>
      prisma.product.groupBy({
        by: ["shopId", "currency"],
        where: { ...where, shopId: { in: ids } },
        _min: { priceCents: true },
      }),
    ),
  ]);
  const out = new Map<string, { previews: { productId: string; image: string }[]; fromUsdCents: number | null }>();
  for (const id of ids) out.set(id, { previews: [], fromUsdCents: null });
  for (const row of rows) {
    const slot = out.get(row.shopId);
    const image = mediaCoverUrl(row.images);
    if (slot && image && slot.previews.length < PREVIEWS) slot.previews.push({ productId: row.id, image });
  }
  for (const row of prices) {
    const slot = out.get(row.shopId);
    const cents = row._min.priceCents;
    if (!slot || cents == null) continue;
    const usd = row.currency === "CDF" ? Math.round(cents / DEFAULT_FX.cdfPerUsd) : cents;
    slot.fromUsdCents = slot.fromUsdCents == null ? usd : Math.min(slot.fromUsdCents, usd);
  }
  return out;
}

const CARD_SELECT = {
  id: true,
  slug: true,
  name: true,
  description: true,
  logoUrl: true,
  coverUrl: true,
  commune: true,
  quartier: true,
  verification: true,
  alwaysOpen: true,
  hoursStart: true,
  hoursEnd: true,
  workDays: true,
  businessType: { select: { id: true, label: true, icon: true, sector: true } },
  city: { select: { id: true, name: true } },
  _count: { select: { products: { where: { status: "ACTIVE" } } } },
} satisfies Prisma.ShopSelect;

export type BusinessCard = {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  logoUrl: string | null;
  coverUrl: string | null;
  type: { id: string; label: string; icon: string; sector: string } | null;
  entry: MarketEntryId;
  /** Vérifié par l'équipe Kuetu Shop (pharmacies, santé). */
  verified: boolean;
  city: { id: string; name: string } | null;
  commune: string | null;
  quartier: string | null;
  /** Distance au point demandé ; null sans position. */
  km: number | null;
  /** Ouvert maintenant ; null : horaires non renseignés. */
  openNow: boolean | null;
  alwaysOpen: boolean;
  hoursStart: string | null;
  hoursEnd: string | null;
  /** Livraison ouverte dans sa ville (sinon retrait en boutique). */
  delivery: boolean;
  productsCount: number;
  /** Prix du moins cher de ses articles (filtres compris), en centimes USD. */
  fromUsdCents: number | null;
  previews: { productId: string; image: string }[];
};

/** Une page de Business, triée et filtrée. */
/**
 * Rayon exact et « ouvert maintenant » : calculés ici (heure locale de chaque
 * ville), pas dans la base. La recherche et les compteurs passent par là.
 */
function screen<T extends Candidate>(candidates: T[], query: DirectoryQuery, now: Date) {
  const km = new Map<string, number>();
  let rows = candidates;
  if (query.near) {
    const near = query.near;
    for (const shop of rows) km.set(shop.id, haversineKm(near.lat, near.lng, shop.lat, shop.lng));
    rows = rows.filter((shop) => (km.get(shop.id) ?? Infinity) <= (query.radiusKm ?? Infinity));
  }
  const open = new Map<string, boolean | null>();
  for (const shop of rows) {
    const zone = shopTimeZone(shop.city ? { ...shop.city, timezone: shop.city.country.timezone } : null);
    open.set(shop.id, isOpenAt(shop, zone, now));
  }
  if (query.open) rows = rows.filter((shop) => open.get(shop.id) === true);
  return { rows, km, open };
}

export async function searchBusinesses(query: DirectoryQuery, now = new Date()) {
  const where = await shopWhere(query);
  const candidates: Candidate[] = await withDbRetry(() =>
    prisma.shop.findMany({ where, select: CANDIDATE_SELECT, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: CANDIDATES_MAX }),
  );
  const screened = screen(candidates, query, now);
  const { km, open } = screened;
  let rows = screened.rows;

  const score = query.sort === "popular" ? await popularity(rows.map((shop) => shop.id), now) : new Map<string, number>();
  const time = (shop: Candidate) => shop.createdAt.getTime();
  rows = [...rows].sort((a, b) => {
    if (query.sort === "near") return (km.get(a.id) ?? 0) - (km.get(b.id) ?? 0) || time(b) - time(a);
    if (query.sort === "popular") return (score.get(b.id) ?? 0) - (score.get(a.id) ?? 0) || time(b) - time(a);
    return time(b) - time(a);
  });

  const start = query.page * query.limit;
  const pageIds = rows.slice(start, start + query.limit).map((shop) => shop.id);
  const [cards, shown, deliveryIds] = await Promise.all([
    withDbRetry(() => prisma.shop.findMany({ where: { id: { in: pageIds } }, select: CARD_SELECT })),
    showcase(pageIds, query),
    deliveryCityIds(),
  ]);
  const byId = new Map(cards.map((card) => [card.id, card]));
  const delivers = new Set(deliveryIds);
  const businesses: BusinessCard[] = pageIds.flatMap((id) => {
    const shop = byId.get(id);
    const candidate = rows.find((row) => row.id === id);
    if (!shop || !candidate) return [];
    const extra = shown.get(id);
    return [
      {
        id: shop.id,
        slug: shop.slug,
        name: shop.name,
        description: shop.description,
        logoUrl: shop.logoUrl,
        coverUrl: shop.coverUrl,
        type: shop.businessType,
        entry: entryOfType(shop.businessType),
        verified: shop.verification === "APPROVED",
        city: shop.city,
        commune: shop.commune || null,
        quartier: shop.quartier || null,
        km: km.has(id) ? Math.round((km.get(id) ?? 0) * 10) / 10 : null,
        openNow: open.get(id) ?? null,
        alwaysOpen: shop.alwaysOpen,
        hoursStart: shop.hoursStart,
        hoursEnd: shop.hoursEnd,
        delivery: Boolean(candidate.cityId && delivers.has(candidate.cityId)),
        productsCount: shop._count.products,
        fromUsdCents: extra?.fromUsdCents ?? null,
        previews: extra?.previews ?? [],
      },
    ];
  });
  return {
    businesses,
    total: rows.length,
    /** Page suivante ; null : c'était la dernière. */
    nextPage: start + query.limit < rows.length ? query.page + 1 : null,
    /** Plus de Business que ceux examinés : affiner la recherche. */
    truncated: candidates.length >= CANDIDATES_MAX,
  };
}

/**
 * Compteurs pour les choix : Business par entrée et par type (lieu, catégorie
 * et prix compris, sans l'entrée ni le type eux-mêmes), villes et communes.
 */
export async function directoryFacets(query: DirectoryQuery, now = new Date()) {
  const types = await businessTypes();
  const [where, cityWhere, communeWhere] = await Promise.all([
    shopWhere(query, { skipKind: true }),
    shopWhere({ ...query, city: undefined, commune: undefined, quartier: undefined }),
    shopWhere({ ...query, commune: undefined, quartier: undefined }),
  ]);
  type Tally = { key: string | null; count: number }[];
  // Ouvert maintenant ou rayon : on compte après le même tri que la recherche
  // (sinon « Boutiques 206 » pour 91 résultats). Sans eux, la base compte juste.
  const screened = Boolean(query.open || query.near);
  const tally = async (w: Prisma.ShopWhereInput, key: "businessTypeId" | "cityId" | "commune"): Promise<Tally> => {
    const rows = await withDbRetry(() =>
      prisma.shop.findMany({
        where: w,
        select: { ...CANDIDATE_SELECT, commune: true },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: CANDIDATES_MAX,
      }),
    );
    const counts = new Map<string | null, number>();
    for (const shop of screen(rows, query, now).rows) counts.set(shop[key], (counts.get(shop[key]) ?? 0) + 1);
    return [...counts.entries()].map(([k, count]) => ({ key: k, count }));
  };
  const [byType, byCity, byCommune]: Tally[] = await Promise.all([
    screened
      ? tally(where, "businessTypeId")
      : withDbRetry(() => prisma.shop.groupBy({ by: ["businessTypeId"], where, _count: true })).then((rows) =>
          rows.map((row) => ({ key: row.businessTypeId, count: row._count })),
        ),
    screened
      ? tally(cityWhere, "cityId")
      : withDbRetry(() => prisma.shop.groupBy({ by: ["cityId"], where: cityWhere, _count: true })).then((rows) =>
          rows.map((row) => ({ key: row.cityId, count: row._count })),
        ),
    !query.city
      ? Promise.resolve([])
      : screened
        ? tally(communeWhere, "commune")
        : withDbRetry(() => prisma.shop.groupBy({ by: ["commune"], where: communeWhere, _count: true })).then((rows) =>
            rows.map((row) => ({ key: row.commune, count: row._count })),
          ),
  ]);
  const typeById = new Map(types.map((type) => [type.id, type]));
  const entries = new Map<MarketEntryId, number>(MARKET_ENTRIES.map((entry) => [entry.id, 0]));
  for (const row of byType) {
    const id = entryOfType(row.key ? typeById.get(row.key) : null);
    entries.set(id, (entries.get(id) ?? 0) + row.count);
  }
  const cityIds = byCity.flatMap((row) => (row.key ? [row.key] : []));
  const cities = await withDbRetry(() =>
    prisma.city.findMany({ where: { id: { in: cityIds } }, select: { id: true, name: true } }),
  );
  const cityName = new Map(cities.map((city) => [city.id, city.name]));
  const communes = new Map<string, number>();
  for (const row of byCommune) {
    const name = row.key?.trim();
    if (!name) continue;
    const key = name.toLocaleLowerCase("fr");
    const label = [...communes.keys()].find((item) => item.toLocaleLowerCase("fr") === key) ?? name;
    communes.set(label, (communes.get(label) ?? 0) + row.count);
  }
  return {
    entries: MARKET_ENTRIES.map((entry) => ({ id: entry.id, label: entry.label, hint: entry.hint, count: entries.get(entry.id) ?? 0 })),
    /** Types qui ont des Business, dans l'entrée choisie s'il y en a une. */
    types: byType
      .flatMap((row) => {
        const type = row.key ? typeById.get(row.key) : undefined;
        if (!type || (query.entry && entryOfType(type) !== query.entry)) return [];
        return [{ id: type.id, label: type.label, icon: type.icon, sector: type.sector, count: row.count }];
      })
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, "fr")),
    cities: byCity
      .flatMap((row) => (row.key && cityName.has(row.key) ? [{ id: row.key, name: cityName.get(row.key)!, count: row.count }] : []))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, "fr")),
    communes: [...communes.entries()]
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, "fr")),
    deliveryCityIds: await deliveryCityIds(),
  };
}
