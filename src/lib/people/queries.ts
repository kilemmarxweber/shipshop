/**
 * Gestion des utilisateurs — lectures paginées, filtrées côté serveur.
 * Aucune écriture ici. Les accès sont vérifiés par l'appelant (access.ts).
 */
import { Prisma } from "@/generated/prisma/client";
import { isPhoneBackedEmail, PHONE_EMAIL_DOMAIN } from "@/lib/auth-register";
import { reachablePhone } from "@/lib/phone";
import { prisma, withDbRetry } from "@/lib/prisma";
import { partnerStatus } from "@/lib/people/partner-status";
import { surveyedPosition } from "@/lib/people/place";
import { mediaCoverUrl } from "@/lib/media";

// ─── Paramètres de liste ────────────────────────────────────────────────────

export type PeopleStatus = "all" | "active" | "suspended";
export type JoinedRange = "all" | "7d" | "30d" | "90d" | "365d";
export type CourierKind = "all" | "independent" | "partner" | "shop" | "unavailable";

export type ListParams = {
  q: string;
  status: PeopleStatus;
  joined: JoinedRange;
  page: number;
  pageSize: number;
  kind: CourierKind;
};

const STATUSES = new Set<PeopleStatus>(["all", "active", "suspended"]);
const RANGES = new Set<JoinedRange>(["all", "7d", "30d", "90d", "365d"]);
const KINDS = new Set<CourierKind>(["all", "independent", "partner", "shop", "unavailable"]);
const RANGE_DAYS: Record<Exclude<JoinedRange, "all">, number> = {
  "7d": 7,
  "30d": 30,
  "90d": 90,
  "365d": 365,
};

/** Lit et borne les paramètres ; une valeur inconnue retombe sur le défaut. */
export function parseListParams(search: URLSearchParams): ListParams {
  const q = (search.get("q") ?? "").trim().slice(0, 80);
  const status = search.get("status") as PeopleStatus;
  const joined = search.get("joined") as JoinedRange;
  const kind = search.get("kind") as CourierKind;
  const page = Math.min(500, Math.max(1, Number.parseInt(search.get("page") ?? "1", 10) || 1));
  const size = Number.parseInt(search.get("pageSize") ?? "20", 10) || 20;
  return {
    q,
    status: STATUSES.has(status) ? status : "all",
    joined: RANGES.has(joined) ? joined : "all",
    kind: KINDS.has(kind) ? kind : "all",
    page,
    pageSize: Math.min(50, Math.max(5, size)),
  };
}

export function joinedSince(range: JoinedRange, now = new Date()) {
  if (range === "all") return null;
  return new Date(now.getTime() - RANGE_DAYS[range] * 24 * 60 * 60 * 1000);
}

function likePattern(q: string) {
  return `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

export type Page<T> = {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
  hasMore: boolean;
};

function pageOf<T>(items: T[], total: number, params: ListParams): Page<T> {
  return {
    items,
    page: params.page,
    pageSize: params.pageSize,
    total,
    hasMore: params.page * params.pageSize < total,
  };
}

export type Counts = { total: number; active: number; suspended: number };

// ─── Statuts de commande ────────────────────────────────────────────────────

const DONE = new Set(["DELIVERED", "PICKED_UP"]);
const ONGOING = new Set([
  "PAID",
  "ASSIGNED",
  "FULFILLING",
  "OUT_FOR_DELIVERY",
  "READY_FOR_PICKUP",
  "AWAITING_CONFIRM",
]);
const CANCELLED = new Set(["CANCELLED", "REFUNDED"]);
const ONGOING_LIST = [...ONGOING] as Prisma.EnumOrderStatusFilter["in"];

export type ActivityStats = {
  total: number;
  completed: number;
  ongoing: number;
  cancelled: number;
  failed: number;
  incidents: number;
  /** Livrées / (livrées + échouées), en %. Null sans course terminée. */
  successRate: number | null;
  /** Minutes moyennes entre l'acceptation et la remise. */
  avgDeliveryMin: number | null;
};

function emptyStats(): ActivityStats {
  return {
    total: 0,
    completed: 0,
    ongoing: 0,
    cancelled: 0,
    failed: 0,
    incidents: 0,
    successRate: null,
    avgDeliveryMin: null,
  };
}

function addStatus(stats: ActivityStats, status: string, count: number) {
  stats.total += count;
  if (DONE.has(status)) stats.completed += count;
  else if (ONGOING.has(status)) stats.ongoing += count;
  else if (CANCELLED.has(status)) stats.cancelled += count;
  else if (status === "FAILED") stats.failed += count;
}

function finishStats(stats: ActivityStats) {
  const ended = stats.completed + stats.failed;
  stats.successRate = ended > 0 ? Math.round((stats.completed / ended) * 100) : null;
  return stats;
}

/** Activité des courses répondant à `where` (livreur, partenaire, boutique…). */
export async function deliveryActivity(where: Prisma.OrderWhereInput): Promise<ActivityStats> {
  const [groups, incidents, timing] = await Promise.all([
    withDbRetry(() =>
      prisma.order.groupBy({ by: ["status"], where, _count: { _all: true } }),
    ),
    withDbRetry(() => prisma.deliveryIncident.count({ where: { order: where } })),
    withDbRetry(() =>
      prisma.order.findMany({
        where: {
          ...where,
          deliveredAt: { not: null },
          courierAcceptedAt: { not: null },
        },
        select: { deliveredAt: true, courierAcceptedAt: true },
        orderBy: { deliveredAt: "desc" },
        take: 200,
      }),
    ),
  ]);
  const stats = emptyStats();
  for (const group of groups) addStatus(stats, group.status, group._count._all);
  stats.incidents = incidents;
  const minutes = timing
    .map((row) => (row.deliveredAt!.getTime() - row.courierAcceptedAt!.getTime()) / 60_000)
    .filter((value) => value > 0 && value < 24 * 60);
  stats.avgDeliveryMin =
    minutes.length > 0
      ? Math.round(minutes.reduce((sum, value) => sum + value, 0) / minutes.length)
      : null;
  return finishStats(stats);
}

/** Compteurs par livreur (une seule requête groupée). */
export async function statsByCourier(courierIds: string[], extra: Prisma.OrderWhereInput = {}) {
  const map = new Map<string, ActivityStats>();
  if (courierIds.length === 0) return map;
  const groups = await withDbRetry(() =>
    prisma.order.groupBy({
      by: ["courierId", "status"],
      where: { ...extra, courierId: { in: courierIds } },
      _count: { _all: true },
    }),
  );
  for (const group of groups) {
    if (!group.courierId) continue;
    const stats = map.get(group.courierId) ?? emptyStats();
    addStatus(stats, group.status, group._count._all);
    map.set(group.courierId, stats);
  }
  for (const stats of map.values()) finishStats(stats);
  return map;
}

// ─── Coordonnées ────────────────────────────────────────────────────────────

/** Coordonnées montrables : jamais de numéro provisoire ni d'e-mail technique. */
export function contactOf(user: { email: string; phone: string | null }) {
  return {
    phone: reachablePhone(user.phone),
    email: isPhoneBackedEmail(user.email) ? null : user.email,
  };
}

// ─── Vendeurs (propriétaire de la boutique) ─────────────────────────────────

export async function shopSellers(shopId: string) {
  const shop = await withDbRetry(() =>
    prisma.shop.findUnique({
      where: { id: shopId },
      select: {
        id: true,
        createdAt: true,
        owner: {
          select: {
            id: true,
            name: true,
            image: true,
            email: true,
            phone: true,
            createdAt: true,
            disabledAt: true,
          },
        },
      },
    }),
  );
  if (!shop?.owner) return { items: [], counts: { total: 0, active: 0, suspended: 0 } };
  const [products, activeProducts, orders, lastProduct, lastOrder] = await Promise.all([
    withDbRetry(() => prisma.product.count({ where: { shopId } })),
    withDbRetry(() => prisma.product.count({ where: { shopId, status: "ACTIVE" } })),
    withDbRetry(() => prisma.order.count({ where: { shopId } })),
    withDbRetry(() =>
      prisma.product.findFirst({
        where: { shopId },
        orderBy: { createdAt: "desc" },
        select: { createdAt: true },
      }),
    ),
    withDbRetry(() =>
      prisma.order.findFirst({
        where: { shopId },
        orderBy: { createdAt: "desc" },
        select: { createdAt: true },
      }),
    ),
  ]);
  const owner = shop.owner;
  const item = {
    id: owner.id,
    name: owner.name,
    image: owner.image,
    role: "owner" as const,
    ...contactOf(owner),
    joinedAt: owner.createdAt,
    sellerSince: shop.createdAt,
    suspended: Boolean(owner.disabledAt),
    products,
    activeProducts,
    orders,
    /** Activité récente : dernier produit publié, dernière commande reçue. */
    lastProductAt: lastProduct?.createdAt ?? null,
    lastOrderAt: lastOrder?.createdAt ?? null,
  };
  return {
    items: [item],
    counts: { total: 1, active: item.suspended ? 0 : 1, suspended: item.suspended ? 1 : 0 },
  };
}

// ─── Clients ────────────────────────────────────────────────────────────────

/**
 * Client d'une boutique = a passé au moins une commande chez elle, ou une
 * précommande ShipDeal acceptée ou payée.
 */
function customersCte(shopId: string) {
  return Prisma.sql`
    WITH touch AS (
      SELECT o."buyerId" AS uid, COUNT(*)::int AS orders, MIN(o."createdAt") AS first_at, MAX(o."createdAt") AS last_at
      FROM "order" o
      WHERE o."shopId" = ${shopId}
      GROUP BY o."buyerId"
      UNION ALL
      SELECT d."buyerUserId" AS uid, 0 AS orders, MIN(d."createdAt") AS first_at, MAX(d."createdAt") AS last_at
      FROM "ship_deal" d
      WHERE d."shopId" = ${shopId} AND d."status" IN ('ACCEPTED', 'PAID')
      GROUP BY d."buyerUserId"
    ),
    agg AS (
      SELECT uid, SUM(orders)::int AS orders, MIN(first_at) AS first_at, MAX(last_at) AS last_at
      FROM touch
      GROUP BY uid
    )`;
}

export async function customerCounts(shopId: string): Promise<Counts> {
  const rows = await withDbRetry(() =>
    prisma.$queryRaw<Counts[]>(Prisma.sql`
      ${customersCte(shopId)}
      SELECT
        COUNT(*)::int AS total,
        (COUNT(*) FILTER (WHERE u."disabledAt" IS NULL))::int AS active,
        (COUNT(*) FILTER (WHERE u."disabledAt" IS NOT NULL))::int AS suspended
      FROM agg JOIN "user" u ON u.id = agg.uid`),
  );
  return rows[0] ?? { total: 0, active: 0, suspended: 0 };
}

type CustomerRow = {
  id: string;
  name: string;
  image: string | null;
  email: string;
  phone: string | null;
  joinedAt: Date;
  disabledAt: Date | null;
  orders: number;
  firstAt: Date;
  lastAt: Date;
  total: number;
};

export async function listCustomers(shopId: string, params: ListParams) {
  const since = joinedSince(params.joined);
  const filters: Prisma.Sql[] = [];
  if (params.status === "active") filters.push(Prisma.sql`u."disabledAt" IS NULL`);
  if (params.status === "suspended") filters.push(Prisma.sql`u."disabledAt" IS NOT NULL`);
  if (since) filters.push(Prisma.sql`u."createdAt" >= ${since}`);
  if (params.q) {
    const like = likePattern(params.q);
    filters.push(Prisma.sql`(
      u.name ILIKE ${like}
      OR u.phone ILIKE ${like}
      OR (u.email ILIKE ${like} AND u.email NOT ILIKE ${`%@${PHONE_EMAIL_DOMAIN}`})
    )`);
  }
  const where = filters.length
    ? Prisma.sql`WHERE ${Prisma.join(filters, " AND ")}`
    : Prisma.empty;
  const offset = (params.page - 1) * params.pageSize;
  const rows = await withDbRetry(() =>
    prisma.$queryRaw<CustomerRow[]>(Prisma.sql`
      ${customersCte(shopId)}
      SELECT u.id, u.name, u.image, u.email, u.phone,
             u."createdAt" AS "joinedAt", u."disabledAt",
             agg.orders, agg.first_at AS "firstAt", agg.last_at AS "lastAt",
             (COUNT(*) OVER ())::int AS total
      FROM agg JOIN "user" u ON u.id = agg.uid
      ${where}
      ORDER BY agg.last_at DESC, u.id
      LIMIT ${params.pageSize} OFFSET ${offset}`),
  );
  const items = rows.map((row) => ({
    id: row.id,
    name: row.name,
    image: row.image,
    ...contactOf(row),
    joinedAt: row.joinedAt,
    suspended: Boolean(row.disabledAt),
    orders: row.orders,
    firstInteractionAt: row.firstAt,
    lastActivityAt: row.lastAt,
  }));
  // Page au-delà de la fin : pas de ligne, donc pas de total ; on le recalcule.
  const total = rows[0]?.total ?? (params.page > 1 ? await countFiltered(shopId, where) : 0);
  return pageOf(items, total, params);
}

async function countFiltered(shopId: string, where: Prisma.Sql) {
  const rows = await withDbRetry(() =>
    prisma.$queryRaw<{ total: number }[]>(Prisma.sql`
      ${customersCte(shopId)}
      SELECT COUNT(*)::int AS total FROM agg JOIN "user" u ON u.id = agg.uid ${where}`),
  );
  return rows[0]?.total ?? 0;
}

/** Fiche client — null si la personne n'est pas cliente de cette boutique. */
export async function customerDetail(shopId: string, userId: string) {
  const link = await withDbRetry(() =>
    prisma.$queryRaw<{ orders: number; firstAt: Date; lastAt: Date }[]>(Prisma.sql`
      ${customersCte(shopId)}
      SELECT orders, first_at AS "firstAt", last_at AS "lastAt" FROM agg WHERE uid = ${userId}`),
  );
  if (link.length === 0) return null;

  const [user, orders, totals, deals, notes] = await Promise.all([
    withDbRetry(() =>
      prisma.user.findUnique({
        where: { id: userId },
        select: {
          id: true,
          name: true,
          image: true,
          email: true,
          phone: true,
          createdAt: true,
          disabledAt: true,
        },
      }),
    ),
    withDbRetry(() =>
      prisma.order.findMany({
        where: { shopId, buyerId: userId },
        select: {
          id: true,
          status: true,
          totalCents: true,
          amountCents: true,
          quantity: true,
          fulfillmentType: true,
          createdAt: true,
          product: { select: { id: true, title: true, currency: true, images: true } },
        },
        orderBy: { createdAt: "desc" },
        take: 20,
      }),
    ),
    withDbRetry(() =>
      prisma.$queryRaw<{ currency: string; cents: bigint; orders: number }[]>(Prisma.sql`
        SELECT p.currency,
               SUM(COALESCE(NULLIF(o."totalCents", 0), o."amountCents"))::bigint AS cents,
               COUNT(*)::int AS orders
        FROM "order" o JOIN "product" p ON p.id = o."productId"
        WHERE o."shopId" = ${shopId} AND o."buyerId" = ${userId}
          AND o."status" NOT IN ('CANCELLED', 'REFUNDED', 'FAILED')
        GROUP BY p.currency
        ORDER BY cents DESC`),
    ),
    withDbRetry(() =>
      prisma.shipDeal.count({
        where: { shopId, buyerUserId: userId, status: { in: ["ACCEPTED", "PAID"] } },
      }),
    ),
    listCustomerNotes(shopId, userId),
  ]);
  if (!user) return null;

  return {
    id: user.id,
    name: user.name,
    image: user.image,
    ...contactOf(user),
    joinedAt: user.createdAt,
    suspended: Boolean(user.disabledAt),
    firstInteractionAt: link[0]!.firstAt,
    lastActivityAt: link[0]!.lastAt,
    orderCount: link[0]!.orders,
    preorders: deals,
    spent: totals.map((row) => ({
      currency: row.currency,
      cents: Number(row.cents),
      orders: row.orders,
    })),
    orders: orders.map((order) => ({
      id: order.id,
      status: order.status,
      totalCents: order.totalCents || order.amountCents,
      currency: order.product.currency,
      quantity: order.quantity,
      fulfillmentType: order.fulfillmentType,
      createdAt: order.createdAt,
      product: {
        id: order.product.id,
        title: order.product.title,
        image: mediaCoverUrl(order.product.images),
      },
    })),
    notes,
  };
}

export async function listCustomerNotes(shopId: string, customerUserId: string) {
  const notes = await withDbRetry(() =>
    prisma.shopCustomerNote.findMany({
      where: { shopId, customerUserId, deletedAt: null },
      select: {
        id: true,
        body: true,
        createdAt: true,
        author: { select: { id: true, name: true } },
      },
      orderBy: { createdAt: "desc" },
      take: 50,
    }),
  );
  return notes.map((note) => ({
    id: note.id,
    body: note.body,
    createdAt: note.createdAt,
    author: note.author ? { id: note.author.id, name: note.author.name } : null,
  }));
}

// ─── Livreurs ───────────────────────────────────────────────────────────────

/** Livreur « de la boutique » : rattaché à elle, ou a déjà livré l'une de ses commandes. */
function shopCourierWhere(shopId: string): Prisma.CourierWhereInput {
  return { OR: [{ shopId }, { orders: { some: { shopId } } }] };
}

const courierCardSelect = {
  id: true,
  name: true,
  firstName: true,
  lastName: true,
  phone: true,
  email: true,
  shopId: true,
  companyId: true,
  isAvailable: true,
  archivedAt: true,
  lastSeenAt: true,
  createdAt: true,
  accountProvisionedAt: true,
  accountProvisionedByCompanyId: true,
  zone: { select: { id: true, commune: true } },
  zones: {
    select: { zone: { select: { id: true, commune: true } } },
    orderBy: { createdAt: "asc" },
  },
  company: {
    select: { id: true, legalName: true, logoUrl: true, isActive: true, endedAt: true },
  },
  user: { select: { id: true, image: true } },
} satisfies Prisma.CourierSelect;

type CourierCard = Prisma.CourierGetPayload<{ select: typeof courierCardSelect }>;

/**
 * Indépendant (plateforme, sans partenaire), d'un partenaire, ou affecté à
 * une boutique. `unavailable` s'ajoute à part : c'est un état passager.
 */
export function courierKind(courier: { shopId: string | null; companyId: string | null }) {
  if (courier.shopId) return "shop" as const;
  if (courier.companyId) return "partner" as const;
  return "independent" as const;
}

function courierZones(courier: CourierCard) {
  const zones = courier.zones.map((row) => row.zone);
  // Zone principale en tête ; ancienne donnée sans ligne `courier_zone` : la principale seule.
  if (courier.zone && !zones.some((zone) => zone.id === courier.zone!.id)) zones.unshift(courier.zone);
  return zones.sort((a, b) => (a.id === courier.zone?.id ? -1 : b.id === courier.zone?.id ? 1 : 0));
}

function courierCard(courier: CourierCard, stats?: ActivityStats, forShopId?: string) {
  return {
    id: courier.id,
    name: courier.name,
    image: courier.user?.image ?? null,
    phone: courier.phone,
    email: courier.email,
    kind: courierKind(courier),
    /** Affecté à la boutique consultée (et non à une autre). */
    assignedHere: forShopId ? courier.shopId === forShopId : undefined,
    available: courier.isAvailable && !courier.archivedAt,
    suspended: Boolean(courier.archivedAt),
    hasAccount: Boolean(courier.user),
    /**
     * Compte créé par une organisation (mot de passe provisoire) : `partner`
     * (par son partenaire actuel), `platform`, ou null (compte personnel).
     */
    accountCreatedBy: !courier.accountProvisionedAt
      ? null
      : courier.accountProvisionedByCompanyId
        ? courier.accountProvisionedByCompanyId === courier.companyId
          ? ("partner" as const)
          : null
        : ("platform" as const),
    zone: courier.zone?.commune ?? null,
    zoneId: courier.zone?.id ?? null,
    /** Toutes ses zones (la principale d'abord). */
    zones: courierZones(courier),
    partner: courier.company
      ? {
          id: courier.company.id,
          name: courier.company.legalName,
          logoUrl: courier.company.logoUrl,
          status: partnerStatus(courier.company),
        }
      : null,
    lastSeenAt: courier.lastSeenAt,
    joinedAt: courier.createdAt,
    stats: stats ?? finishStats(emptyStats()),
  };
}

export type CourierCardDto = ReturnType<typeof courierCard>;

function courierFilters(params: ListParams): Prisma.CourierWhereInput[] {
  const and: Prisma.CourierWhereInput[] = [];
  if (params.status === "active") and.push({ archivedAt: null });
  if (params.status === "suspended") and.push({ archivedAt: { not: null } });
  const since = joinedSince(params.joined);
  if (since) and.push({ createdAt: { gte: since } });
  if (params.kind === "unavailable") and.push({ OR: [{ isAvailable: false }, { archivedAt: { not: null } }] });
  if (params.kind === "shop") and.push({ shopId: { not: null } });
  if (params.kind === "partner") and.push({ shopId: null, companyId: { not: null } });
  if (params.kind === "independent") and.push({ shopId: null, companyId: null });
  if (params.q) {
    and.push({
      OR: [
        { name: { contains: params.q, mode: "insensitive" } },
        { phone: { contains: params.q } },
        { email: { contains: params.q, mode: "insensitive" } },
      ],
    });
  }
  return and;
}

async function courierPage(
  base: Prisma.CourierWhereInput,
  params: ListParams,
  statsScope: Prisma.OrderWhereInput,
  forShopId?: string,
) {
  const where: Prisma.CourierWhereInput = { AND: [base, ...courierFilters(params)] };
  const [rows, total] = await Promise.all([
    withDbRetry(() =>
      prisma.courier.findMany({
        where,
        select: courierCardSelect,
        orderBy: [{ archivedAt: { sort: "asc", nulls: "first" } }, { name: "asc" }, { id: "asc" }],
        skip: (params.page - 1) * params.pageSize,
        take: params.pageSize,
      }),
    ),
    withDbRetry(() => prisma.courier.count({ where })),
  ]);
  const stats = await statsByCourier(
    rows.map((row) => row.id),
    statsScope,
  );
  return pageOf(
    rows.map((row) => courierCard(row, stats.get(row.id), forShopId)),
    total,
    params,
  );
}

async function courierCounts(base: Prisma.CourierWhereInput): Promise<Counts> {
  const [total, suspended] = await Promise.all([
    withDbRetry(() => prisma.courier.count({ where: base })),
    withDbRetry(() =>
      prisma.courier.count({ where: { AND: [base, { archivedAt: { not: null } }] } }),
    ),
  ]);
  return { total, active: total - suspended, suspended };
}

export function shopCourierCounts(shopId: string) {
  return courierCounts(shopCourierWhere(shopId));
}

export function listShopCouriers(shopId: string, params: ListParams) {
  return courierPage(shopCourierWhere(shopId), params, { shopId }, shopId);
}

export function listPartnerCouriers(companyId: string, params: ListParams) {
  return courierPage({ companyId }, params, {});
}

const ONGOING_SELECT = {
  id: true,
  status: true,
  deliveryStage: true,
  deliveryCommune: true,
  etaAt: true,
  createdAt: true,
  deliveredAt: true,
  shop: { select: { id: true, name: true } },
  product: { select: { title: true, images: true } },
} satisfies Prisma.OrderSelect;

type DeliveryRow = Prisma.OrderGetPayload<{ select: typeof ONGOING_SELECT }>;

function deliveryRow(order: DeliveryRow) {
  return {
    id: order.id,
    status: order.status,
    stage: order.deliveryStage,
    commune: order.deliveryCommune,
    etaAt: order.etaAt,
    createdAt: order.createdAt,
    deliveredAt: order.deliveredAt,
    shop: order.shop,
    product: { title: order.product.title, image: mediaCoverUrl(order.product.images) },
  };
}

/** Adresse détaillée d'un livreur ou d'un partenaire, pour la modifier. */
const placeSelect = {
  address: true,
  commune: true,
  quartier: true,
  avenue: true,
  parcelle: true,
  city: { select: { id: true, name: true, lat: true, lng: true } },
} as const;

type PlaceRow = Record<"commune" | "quartier" | "avenue" | "parcelle", string | null> & {
  city: { id: string; name: string } | null;
};

function placeView(row: PlaceRow, at: { lat: number; lng: number } | null) {
  const { commune, quartier, avenue, parcelle } = row;
  return {
    city: row.city && { id: row.city.id, name: row.city.name },
    commune,
    quartier,
    avenue,
    parcelle,
    lat: at?.lat ?? null,
    lng: at?.lng ?? null,
  };
}

/**
 * Fiche livreur. `shopId` limite les courses et l'activité à cette boutique
 * (et vérifie que le livreur travaille avec elle) ; sans, tout est visible.
 */
export async function courierDetail(courierId: string, opts: { shopId?: string; companyId?: string }) {
  const where: Prisma.CourierWhereInput = {
    AND: [
      { id: courierId },
      opts.shopId ? shopCourierWhere(opts.shopId) : {},
      opts.companyId ? { companyId: opts.companyId } : {},
    ],
  };
  const courier = await withDbRetry(() =>
    prisma.courier.findFirst({
      where,
      select: {
        ...courierCardSelect,
        ...placeSelect,
        lat: true,
        lng: true,
        zone: { select: { id: true, commune: true, centerLat: true, centerLng: true } },
        archivedReason: true,
        postnom: true,
        vehicleType: true,
        vehicleTypes: true,
        maxWeightGrams: true,
      },
    }),
  );
  if (!courier) return null;
  const scope: Prisma.OrderWhereInput = {
    courierId,
    ...(opts.shopId ? { shopId: opts.shopId } : {}),
  };
  const [activity, ongoing, history, incidents] = await Promise.all([
    deliveryActivity(scope),
    withDbRetry(() =>
      prisma.order.findMany({
        where: { ...scope, status: { in: ONGOING_LIST } },
        select: ONGOING_SELECT,
        orderBy: { createdAt: "desc" },
        take: 20,
      }),
    ),
    withDbRetry(() =>
      prisma.order.findMany({
        where: { ...scope, status: { notIn: ONGOING_LIST } },
        select: ONGOING_SELECT,
        orderBy: { createdAt: "desc" },
        take: 20,
      }),
    ),
    withDbRetry(() =>
      prisma.deliveryIncident.findMany({
        where: { order: scope },
        select: {
          id: true,
          type: true,
          note: true,
          photoUrl: true,
          status: true,
          createdAt: true,
          resolvedAt: true,
          orderId: true,
        },
        orderBy: { createdAt: "desc" },
        take: 10,
      }),
    ),
  ]);
  return {
    ...courierCard(courier, activity, opts.shopId),
    address: courier.address,
    // Adresse détaillée et position : jamais à une boutique.
    place: opts.shopId ? undefined : placeView(courier, surveyedPosition(courier, courier)),
    firstName: courier.firstName,
    lastName: courier.lastName,
    postnom: courier.postnom,
    vehicleType: courier.vehicleType,
    vehicleTypes: courier.vehicleTypes,
    maxWeightGrams: courier.maxWeightGrams,
    suspendedReason: courier.archivedReason,
    ongoing: ongoing.map(deliveryRow),
    history: history.map(deliveryRow),
    incidents: incidents.map((incident) => ({
      id: incident.id,
      type: incident.type,
      note: incident.note,
      photoUrl: incident.photoUrl,
      status: incident.status,
      createdAt: incident.createdAt,
      resolvedAt: incident.resolvedAt,
      orderId: incident.orderId,
    })),
  };
}

// ─── Partenaires ────────────────────────────────────────────────────────────

const partnerCardSelect = {
  id: true,
  legalName: true,
  logoUrl: true,
  contactName: true,
  phone: true,
  email: true,
  address: true,
  coverage: true,
  isActive: true,
  suspendedAt: true,
  endedAt: true,
  statusReason: true,
  createdAt: true,
} satisfies Prisma.CourierCompanySelect;

type PartnerRow = Prisma.CourierCompanyGetPayload<{ select: typeof partnerCardSelect }>;

function partnerCard(row: PartnerRow, couriers: number) {
  return {
    id: row.id,
    name: row.legalName,
    logoUrl: row.logoUrl,
    contactName: row.contactName,
    phone: row.phone,
    email: row.email,
    address: row.address,
    coverage: row.coverage,
    status: partnerStatus(row),
    statusReason: row.statusReason,
    suspendedAt: row.suspendedAt,
    endedAt: row.endedAt,
    joinedAt: row.createdAt,
    couriers,
  };
}

function partnerFilters(params: ListParams): Prisma.CourierCompanyWhereInput[] {
  const and: Prisma.CourierCompanyWhereInput[] = [];
  // « Suspendus » regroupe les partenariats suspendus et terminés.
  if (params.status === "active") and.push({ isActive: true, endedAt: null });
  if (params.status === "suspended") and.push({ OR: [{ isActive: false }, { endedAt: { not: null } }] });
  const since = joinedSince(params.joined);
  if (since) and.push({ createdAt: { gte: since } });
  if (params.q) {
    and.push({
      OR: [
        { legalName: { contains: params.q, mode: "insensitive" } },
        { contactName: { contains: params.q, mode: "insensitive" } },
        { phone: { contains: params.q } },
        { coverage: { contains: params.q, mode: "insensitive" } },
      ],
    });
  }
  return and;
}

/** Partenaires d'une boutique : ceux de ses livreurs (pas de lien direct boutique ↔ partenaire). */
function shopPartnerWhere(shopId: string): Prisma.CourierCompanyWhereInput {
  return { couriers: { some: shopCourierWhere(shopId) } };
}

async function partnerPage(
  base: Prisma.CourierCompanyWhereInput,
  params: ListParams,
  courierScope: (companyId: string) => Prisma.CourierWhereInput,
) {
  const where: Prisma.CourierCompanyWhereInput = { AND: [base, ...partnerFilters(params)] };
  const [rows, total] = await Promise.all([
    withDbRetry(() =>
      prisma.courierCompany.findMany({
        where,
        select: partnerCardSelect,
        orderBy: [{ legalName: "asc" }, { id: "asc" }],
        skip: (params.page - 1) * params.pageSize,
        take: params.pageSize,
      }),
    ),
    withDbRetry(() => prisma.courierCompany.count({ where })),
  ]);
  const counts = await Promise.all(
    rows.map((row) => withDbRetry(() => prisma.courier.count({ where: courierScope(row.id) }))),
  );
  return pageOf(
    rows.map((row, index) => partnerCard(row, counts[index] ?? 0)),
    total,
    params,
  );
}

async function partnerCounts(base: Prisma.CourierCompanyWhereInput): Promise<Counts> {
  const [total, active] = await Promise.all([
    withDbRetry(() => prisma.courierCompany.count({ where: base })),
    withDbRetry(() =>
      prisma.courierCompany.count({ where: { AND: [base, { isActive: true, endedAt: null }] } }),
    ),
  ]);
  return { total, active, suspended: total - active };
}

export function shopPartnerCounts(shopId: string) {
  return partnerCounts(shopPartnerWhere(shopId));
}

export function listShopPartners(shopId: string, params: ListParams) {
  return partnerPage(shopPartnerWhere(shopId), params, (companyId) => ({
    AND: [{ companyId }, shopCourierWhere(shopId)],
  }));
}

/** Partenaires gérés : tous (équipe Kuetu Shop) ou ceux dont on est responsable. */
export function listManagedPartners(companyIds: string[] | null, params: ListParams) {
  return partnerPage(companyIds ? { id: { in: companyIds } } : {}, params, (companyId) => ({
    companyId,
    archivedAt: null,
  }));
}

/**
 * Fiche partenaire. Vue boutique (`shopId`) : informations publiques, ses
 * livreurs qui travaillent avec la boutique et l'activité pour elle. Vue
 * gestion : tout, dont les responsables et les identifiants légaux.
 */
export async function partnerDetail(companyId: string, opts: { shopId?: string; manage: boolean }) {
  const company = await withDbRetry(() =>
    prisma.courierCompany.findFirst({
      where: {
        id: companyId,
        ...(opts.shopId ? shopPartnerWhere(opts.shopId) : {}),
      },
      select: {
        ...partnerCardSelect,
        ...placeSelect,
        lat: true,
        lng: true,
        vehicleTypes: true,
        rccm: true,
        idnat: true,
      },
    }),
  );
  if (!company) return null;
  const courierWhere: Prisma.CourierWhereInput = opts.shopId
    ? { AND: [{ companyId }, shopCourierWhere(opts.shopId)] }
    : { companyId };
  const [couriers, activity, courierTotal, available, members] = await Promise.all([
    withDbRetry(() =>
      prisma.courier.findMany({
        where: courierWhere,
        select: courierCardSelect,
        orderBy: [{ archivedAt: { sort: "asc", nulls: "first" } }, { name: "asc" }],
        take: 50,
      }),
    ),
    deliveryActivity({
      courier: { companyId },
      ...(opts.shopId ? { shopId: opts.shopId } : {}),
    }),
    withDbRetry(() => prisma.courier.count({ where: courierWhere })),
    withDbRetry(() =>
      prisma.courier.count({ where: { AND: [courierWhere, { isAvailable: true, archivedAt: null }] } }),
    ),
    // Responsables : vue gestion seulement (jamais pour une boutique).
    opts.manage
      ? withDbRetry(() =>
          prisma.courierCompanyMember.findMany({
            where: { companyId },
            select: {
              id: true,
              role: true,
              createdAt: true,
              user: { select: { id: true, name: true, image: true, email: true, phone: true } },
            },
            orderBy: { createdAt: "asc" },
          }),
        )
      : Promise.resolve([]),
  ]);
  const stats = await statsByCourier(
    couriers.map((courier) => courier.id),
    opts.shopId ? { shopId: opts.shopId } : {},
  );
  return {
    ...partnerCard(company, courierTotal),
    rccm: company.rccm,
    idnat: company.idnat,
    vehicleTypes: company.vehicleTypes,
    // Position exacte : à ses responsables et à l'équipe Kuetu Shop seulement.
    place: opts.manage
      ? placeView(company, company.lat != null && company.lng != null ? { lat: company.lat, lng: company.lng } : null)
      : undefined,
    availableCouriers: available,
    members: members.map((member) => ({
      id: member.id,
      role: member.role,
      addedAt: member.createdAt,
      user: {
        id: member.user.id,
        name: member.user.name,
        image: member.user.image,
        ...contactOf(member.user),
      },
    })),
    couriers: couriers.map((courier) => courierCard(courier, stats.get(courier.id), opts.shopId)),
    activity,
  };
}
