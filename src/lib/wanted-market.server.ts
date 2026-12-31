import { z } from "zod";
import { Prisma } from "@/generated/prisma/client";
import { CATEGORIES, categoryFilter, LEGACY_FASHION } from "@/lib/categories";
import {
  decodeTimeIdCursor,
  encodeTimeIdCursor,
  parseListLimit,
  PUBLIC_PAGE_SIZE,
} from "@/lib/list-cursor";
import { OPEN_SHOP } from "@/lib/shop-open";
import { prisma, withDbRetry } from "@/lib/prisma";
import { decodeNeedCursor, encodeNeedCursor, needKey } from "@/lib/wanted-need";

/** Demande vue par tout le monde : ni nom, ni quartier, ni avenue, ni prix des offres. */
export type MarketItem = {
  id: string;
  needId: string | null;
  title: string;
  description: string | null;
  image: string | null;
  category: string;
  condition: "NEW_SHOP" | "USED";
  quantity: number | null;
  budgetCents: number;
  /** Fourchette quand plusieurs demandes portent sur l'article. */
  budgetMinCents: number | null;
  budgetMaxCents: number | null;
  currency: string;
  city: string;
  commune: string | null;
  createdAt: Date;
  /** Demandes ouvertes publiées pour cet article. */
  requestCount: number;
  /** Personnes qui ont touché « Moi aussi ». */
  interestCount: number;
  offerCount: number;
  interested: boolean;
  /** L'utilisateur a lui-même une demande ouverte pour cet article. */
  mine: boolean;
};

const categoryIds = CATEGORIES.map((c) => c.id) as [string, ...string[]];

const querySchema = z.object({
  sort: z.enum(["popular", "recent"]),
  category: z.enum([LEGACY_FASHION, ...categoryIds]).optional(),
  condition: z.enum(["NEW_SHOP", "USED"]).optional(),
  city: z.string().trim().min(1).max(80).optional(),
  activity: z.literal("1").optional(),
});

export type MarketQuery = z.infer<typeof querySchema> & {
  limit: number;
  cursor: string | null;
};

/** Filtres de l'adresse ; null si l'un d'eux n'est pas permis. */
export function parseMarketQuery(params: URLSearchParams): MarketQuery | null {
  const raw = Object.fromEntries(
    ["sort", "category", "condition", "city", "activity"]
      .map((name) => [name, params.get(name)] as const)
      .filter(([, value]) => value),
  );
  const parsed = querySchema.safeParse(raw);
  if (!parsed.success) return null;
  const cursor = params.get("cursor");
  if (cursor) {
    const known =
      parsed.data.sort === "popular" ? decodeNeedCursor(cursor) : decodeTimeIdCursor(cursor);
    if (!known) return null;
  }
  return {
    ...parsed.data,
    limit: parseListLimit(params.get("limit"), PUBLIC_PAGE_SIZE),
    cursor,
  };
}

/** Catégories vendues par ce compte : son activité. */
async function soldCategories(userId: string) {
  const rows = await withDbRetry(() =>
    prisma.product.groupBy({
      by: ["category"],
      where: {
        wantedRequestId: null,
        shop: { ownerUserId: userId, ...OPEN_SHOP, isOccasionStall: false },
      },
    }),
  );
  // Même élargissement que les filtres : « Beauté » couvre parfum, savon et lotion.
  return rows.flatMap((row) => categoryFilter(row.category));
}

async function ownsShop(userId: string | null) {
  if (!userId) return false;
  const shop = await withDbRetry(() =>
    prisma.shop.findFirst({
      where: { ownerUserId: userId, ...OPEN_SHOP, isOccasionStall: false },
      select: { id: true },
    }),
  );
  return Boolean(shop);
}

const and = (parts: Prisma.Sql[]) => Prisma.join(parts, " AND ");

/** Colonnes communes ; `r` : demande montrée, `n` : son article. */
const card = (me: string) => Prisma.sql`
  r."id", r."needId", r."title", LEFT(r."description", 200) AS "description",
  r."images"[1] AS "image", COALESCE(n."category", r."category") AS "category",
  r."condition"::text AS "condition", r."quantity", r."budgetCents", r."currency",
  r."city", r."commune", r."createdAt",
  n."budgetMinCents", n."budgetMaxCents",
  GREATEST(COALESCE(n."requestCount", 1), 1) AS "requestCount",
  COALESCE(n."interestCount", 0) AS "interestCount",
  (SELECT COUNT(*)::int FROM "wanted_offer" o
    WHERE o."requestId" = r."id" AND o."status" <> 'DECLINED') AS "offerCount",
  EXISTS (SELECT 1 FROM "wanted_interest" i
    WHERE i."needId" = n."id" AND i."userId" = ${me} AND i."createdAt" >= n."activeSince") AS "interested"`;

/** Un article par carte, le plus recherché d'abord ; la carte montre sa dernière demande. */
async function popular(where: Prisma.Sql[], q: MarketQuery, me: string, now: Date) {
  const after = decodeNeedCursor(q.cursor);
  if (after) {
    where.push(
      Prisma.sql`(n."score", n."id") < (${after.score}::float8, ${after.id})`,
    );
  }
  const rows = await withDbRetry(
    () => prisma.$queryRaw<(MarketItem & { cursorId: string; score: number })[]>`
      SELECT n."id" AS "cursorId", n."score", ${card(me)},
        EXISTS (SELECT 1 FROM "wanted_request" m
          WHERE m."needId" = n."id" AND m."buyerId" = ${me}
            AND m."status" = 'OPEN' AND m."expiresAt" > ${now}) AS "mine"
      FROM (
        SELECT n.* FROM "wanted_need" n
        WHERE ${and([Prisma.sql`n."requestCount" > 0`, ...where])}
        ORDER BY n."score" DESC, n."id" DESC LIMIT ${q.limit + 1}
      ) n
      LEFT JOIN LATERAL (
        SELECT * FROM "wanted_request" x
        WHERE x."needId" = n."id" AND x."status" = 'OPEN' AND x."expiresAt" > ${now}
        ORDER BY x."createdAt" DESC, x."id" DESC LIMIT 1
      ) r ON TRUE
      ORDER BY n."score" DESC, n."id" DESC`,
  );
  const page = rows.slice(0, q.limit);
  const last = page[page.length - 1];
  return {
    // Dernière demande arrivée à terme il y a moins d'une minute : pas de carte vide.
    rows: page.filter((row) => row.id),
    nextCursor:
      rows.length > q.limit && last ? encodeNeedCursor(last.score, last.cursorId) : null,
  };
}

/** Toutes les demandes des autres, la plus récente d'abord. */
async function recent(where: Prisma.Sql[], q: MarketQuery, me: string, now: Date) {
  const after = decodeTimeIdCursor(q.cursor);
  if (after) {
    where.push(
      Prisma.sql`(r."createdAt", r."id") < (${after.createdAt}, ${after.id})`,
    );
  }
  const rows = await withDbRetry(
    () => prisma.$queryRaw<MarketItem[]>`
      SELECT ${card(me)},
        EXISTS (SELECT 1 FROM "wanted_request" m
          WHERE m."needId" = r."needId" AND m."buyerId" = ${me}
            AND m."status" = 'OPEN' AND m."expiresAt" > ${now}) AS "mine"
      FROM "wanted_request" r
      LEFT JOIN "wanted_need" n ON n."id" = r."needId"
      WHERE ${and([
        Prisma.sql`r."status" = 'OPEN' AND r."expiresAt" > ${now} AND r."buyerId" <> ${me}`,
        ...where,
      ])}
      ORDER BY r."createdAt" DESC, r."id" DESC LIMIT ${q.limit + 1}`,
  );
  const page = rows.slice(0, q.limit);
  const last = page[page.length - 1];
  return {
    rows: page,
    nextCursor:
      rows.length > q.limit && last ? encodeTimeIdCursor(last.createdAt, last.id) : null,
  };
}

/** Marché de la demande : une seule requête par page. */
export async function loadMarket(q: MarketQuery, userId: string | null) {
  // Dit à l'écran s'il propose « Mon activité ». Première page seulement.
  const seller = q.cursor ? undefined : await ownsShop(userId);
  const where: Prisma.Sql[] = [];
  if (q.category) {
    where.push(Prisma.sql`n."category" IN (${Prisma.join(categoryFilter(q.category))})`);
  }
  if (q.condition) {
    where.push(Prisma.sql`n."condition" = ${q.condition}::"WantedCondition"`);
  }
  if (q.city) where.push(Prisma.sql`n."cityKey" = ${needKey(q.city)}`);
  if (q.activity) {
    const sold = userId ? await soldCategories(userId) : [];
    if (!sold.length) return { requests: [], nextCursor: null, seller };
    where.push(Prisma.sql`n."category" IN (${Prisma.join([...new Set(sold)])})`);
  }
  const load = q.sort === "popular" ? popular : recent;
  const { rows, nextCursor } = await load(where, q, userId ?? "", new Date());
  return {
    requests: rows.map(
      (row): MarketItem => ({
        id: row.id,
        needId: row.needId,
        title: row.title,
        description: row.description,
        image: row.image,
        category: row.category,
        condition: row.condition,
        quantity: row.quantity,
        budgetCents: row.budgetCents,
        budgetMinCents: row.budgetMinCents,
        budgetMaxCents: row.budgetMaxCents,
        currency: row.currency,
        city: row.city,
        commune: row.commune,
        createdAt: row.createdAt,
        requestCount: row.requestCount,
        interestCount: row.interestCount,
        offerCount: row.offerCount,
        interested: row.interested,
        mine: row.mine,
      }),
    ),
    nextCursor,
    seller,
  };
}

/**
 * Offres par demande. Le `_count` de Prisma additionne toutes les offres de la
 * base avant de joindre la page ; ici, seules les demandes montrées sont comptées.
 */
export async function countOffers(requestIds: string[]) {
  if (!requestIds.length) return new Map<string, number>();
  const rows = await withDbRetry(() =>
    prisma.wantedOffer.groupBy({
      by: ["requestId"],
      where: { requestId: { in: requestIds } },
      _count: { _all: true },
    }),
  );
  return new Map(rows.map((row) => [row.requestId, row._count._all]));
}
