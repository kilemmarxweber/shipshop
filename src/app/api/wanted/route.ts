import { CATEGORIES, categoryFilter, LEGACY_FASHION, storedCategory } from "@/lib/categories";
import {
    decodeTimeIdCursor,
    pageFromRows,
    parseListLimit,
    PUBLIC_PAGE_SIZE,
    timeIdCursorWhere,
} from "@/lib/list-cursor";
import { prisma, withDbRetry } from "@/lib/prisma";
import { enforceApiSecurity } from "@/lib/security";
import { getSession } from "@/lib/session";
import {
    WANTED_BATCH_MAX,
    WANTED_OPEN_LIMIT,
    wantedExpiresAt,
} from "@/lib/wanted";
import { reopenUnpaidWantedMatches } from "@/lib/wanted-timeout";
import { NextResponse } from "next/server";
import { z } from "zod";
import { refuseWorkAccountPurchase } from "@/lib/work-account";

const categoryIds = CATEGORIES.map((c) => c.id) as [string, ...string[]];

const itemSchema = z.object({
  title: z.string().trim().min(2).max(120),
  description: z.string().trim().max(2000).optional().nullable(),
  images: z.array(z.string().min(1)).max(12).default([]),
  // « Mode » reste accepté : les anciennes versions de l'app l'envoient encore.
  category: z.enum([...categoryIds, LEGACY_FASHION]),
  budgetCents: z.number().int().min(100),
  currency: z.string().min(3).max(8).default("USD"),
  condition: z.enum(["NEW_SHOP", "USED"]),
});

const placeSchema = z.object({
  city: z.string().trim().max(80).optional(),
  commune: z.string().trim().max(80).optional().nullable(),
  quartier: z.string().trim().max(80).optional().nullable(),
  avenue: z.string().trim().max(80).optional().nullable(),
});

const createSchema = itemSchema.merge(placeSchema);

const createManySchema = placeSchema.extend({
  items: z.array(itemSchema).min(1).max(WANTED_BATCH_MAX),
});

const listSelect = {
  id: true,
  title: true,
  description: true,
  images: true,
  category: true,
  budgetCents: true,
  currency: true,
  condition: true,
  city: true,
  commune: true,
  quartier: true,
  avenue: true,
  status: true,
  expiresAt: true,
  createdAt: true,
  updatedAt: true,
  buyer: { select: { id: true, name: true, image: true } },
  _count: { select: { offers: true } },
} as const;

const mineListSelect = {
  ...listSelect,
  offers: {
    orderBy: { createdAt: "desc" as const },
    take: 8,
    select: {
      id: true,
      priceCents: true,
      message: true,
      images: true,
      condition: true,
      status: true,
      createdAt: true,
      updatedAt: true,
      shop: {
        select: { id: true, name: true, slug: true },
      },
      seller: { select: { id: true, name: true, image: true } },
    },
  },
} as const;

export async function GET(req: Request) {
  const session = await getSession();
  const blocked = await enforceApiSecurity({
    request: req,
    bucket: "wanted",
    session,
    hasCursor: new URL(req.url).searchParams.has("cursor"),
  });
  if (blocked) return blocked;
  const { searchParams } = new URL(req.url);
  const mine = searchParams.get("mine") === "1";
  const category = searchParams.get("category");
  const condition = searchParams.get("condition");

  try {
    // Hors du chemin de lecture : sinon « Je cherche » attend le nettoyage
    // (jusqu’à 40 transactions) avant d’afficher la liste.
    void withDbRetry(() =>
      prisma.wantedRequest.updateMany({
        where: { status: "OPEN", expiresAt: { lt: new Date() } },
        data: { status: "EXPIRED" },
      }),
    ).catch(() => undefined);
    void reopenUnpaidWantedMatches();

    if (mine) {
      if (!session) {
        return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
      }
      const requests = await withDbRetry(() =>
        prisma.wantedRequest.findMany({
          where: { buyerId: session.user.id },
          select: mineListSelect,
          orderBy: { createdAt: "desc" },
          take: 50,
        }),
      );
      return NextResponse.json({
        requests: requests.map((row) => ({
          ...row,
          isOwner: true,
        })),
      });
    }

    const cursorRaw = searchParams.get("cursor");
    const paginated = searchParams.has("limit") || Boolean(cursorRaw);
    const limit = paginated
      ? parseListLimit(searchParams.get("limit"), PUBLIC_PAGE_SIZE)
      : 80;
    const cursor = decodeTimeIdCursor(cursorRaw);

    const [fetched, ownOpen] = await Promise.all([
      withDbRetry(() =>
        prisma.wantedRequest.findMany({
          where: {
            status: "OPEN",
            expiresAt: { gt: new Date() },
            ...(category ? { category: { in: categoryFilter(category) } } : {}),
            ...(condition === "NEW_SHOP" || condition === "USED"
              ? { condition }
              : {}),
            ...(cursor ? timeIdCursorWhere(cursor) : {}),
          },
          select: listSelect,
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          take: limit + 1,
        }),
      ),
      session
        ? withDbRetry(() =>
            prisma.wantedRequest.findMany({
              where: {
                buyerId: session.user.id,
                status: "OPEN",
                expiresAt: { gt: new Date() },
              },
              select: listSelect,
              orderBy: { createdAt: "desc" },
              take: WANTED_OPEN_LIMIT,
            }),
          )
        : Promise.resolve([]),
    ]);
    const sliced = pageFromRows(fetched, limit);
    let page = sliced.page;
    if (ownOpen.length) {
      const seen = new Set(page.map((row) => row.id));
      page = [...ownOpen.filter((row) => !seen.has(row.id)), ...page];
    }
    return NextResponse.json({
      requests: page,
      nextCursor: sliced.nextCursor,
    });
  } catch (error) {
    console.error("[wanted GET]", error);
    return NextResponse.json(
      { error: "Demandes indisponibles" },
      { status: 500 },
    );
  }
}

export async function POST(req: Request) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }
  const refused = await refuseWorkAccountPurchase(session.user.id);
  if (refused) return refused;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "JSON invalide" }, { status: 400 });
  }

  const many = createManySchema.safeParse(body);
  const single = createSchema.safeParse(body);
  const items = many.success
    ? many.data.items
    : single.success
      ? [single.data]
      : null;
  const place = many.success ? many.data : single.success ? single.data : null;
  if (!items || !place) {
    return NextResponse.json({ error: "Données invalides" }, { status: 400 });
  }

  try {
    const openCount = await withDbRetry(() =>
      prisma.wantedRequest.count({
        where: { buyerId: session.user.id, status: "OPEN" },
      }),
    );
    if (openCount + items.length > WANTED_OPEN_LIMIT) {
      return NextResponse.json(
        {
          error: `Maximum ${WANTED_OPEN_LIMIT} demandes ouvertes — clôturez-en avant d’en ajouter ${items.length}`,
        },
        { status: 400 },
      );
    }

    const expiresAt = wantedExpiresAt();
    const city = place.city?.trim() || "Kinshasa";
    const commune = place.commune?.trim() || null;
    const quartier = place.quartier?.trim() || null;
    const avenue = place.avenue?.trim() || null;

    const requests = await withDbRetry(() =>
      prisma.$transaction(
        items.map((item) =>
          prisma.wantedRequest.create({
            data: {
              buyerId: session.user.id,
              title: item.title,
              description: item.description?.trim() || null,
              images: item.images,
              category: storedCategory(item.category, item.title),
              budgetCents: item.budgetCents,
              currency: item.currency,
              condition: item.condition,
              city,
              commune,
              quartier,
              avenue,
              expiresAt,
            },
            select: listSelect,
          }),
        ),
      ),
    );

    return NextResponse.json(
      { request: requests[0], requests },
      { status: 201 },
    );
  } catch (error) {
    console.error("[wanted POST]", error);
    return NextResponse.json(
      { error: "Impossible de publier la demande" },
      { status: 500 },
    );
  }
}
