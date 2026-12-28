import { NextResponse } from "next/server";
import { z } from "zod";
import { Prisma } from "@/generated/prisma/client";
import { composeAddress } from "@/lib/address";
import { requirePlatformDeliveryAdmin } from "@/lib/delivery-access";
import { CITY_MAX_REACH_KM, kmBetween } from "@/lib/geo/match";
import { APP_CURRENCIES } from "@/lib/money";
import { auditFromRequest, writeAudit } from "@/lib/payments/ledger";
import { prisma, withDbRetry } from "@/lib/prisma";
import { getSession } from "@/lib/session";
import { OPEN_PARTNER } from "@/lib/shipments/open-partner";
import { MODE_LABEL, TRANSPORT_MODES } from "@/lib/transport/rules";
import { createRate, createRates, createRoute, openRoutesFrom, rateView, TransportError, updateRate } from "@/lib/transport/service";

const mode = z.enum(TRANSPORT_MODES, "Moyen de transport inconnu");
const currency = z.enum(APP_CURRENCIES, "Devise inconnue");
const price = z.number().int().min(1, "Le prix au kilo doit être supérieur à 0").max(100_000_000).nullable();
const days = z.number().int().min(0).max(180, "Délai trop long").nullable();
const day = z.iso.date("Date invalide").nullable();

const rateFields = {
  mode,
  providerId: z.string().min(1).nullable(),
  pricePerKgCents: price,
  minCents: z.number().int().min(0, "Le minimum ne peut pas être négatif").max(100_000_000),
  currency,
  volumetricDivisor: z.number().int().min(1000, "Diviseur entre 1000 et 10000").max(10_000, "Diviseur entre 1000 et 10000").nullable(),
  minDays: days,
  maxDays: days,
  customsCents: z.number().int().min(0, "La douane ne peut pas être négative").max(100_000_000).nullable(),
  validFrom: day,
  validTo: day,
  isActive: z.boolean(),
};
const rateSchema = z.object({
  ...rateFields,
  providerId: rateFields.providerId.default(null),
  minCents: rateFields.minCents.default(0),
  currency: currency.default("USD"),
  volumetricDivisor: rateFields.volumetricDivisor.default(null),
  minDays: days.default(null),
  maxDays: days.default(null),
  customsCents: rateFields.customsCents.default(null),
  validFrom: day.default(null),
  validTo: day.default(null),
  isActive: z.boolean().default(true),
});

const provider = {
  name: z.string().trim().min(2, "Nom du transporteur trop court").max(80),
  modes: z.array(mode).min(1, "Choisissez au moins un moyen de transport").transform((list) => [...new Set(list)]),
  phone: z.string().trim().max(30).nullable(),
  note: z.string().trim().max(300).nullable(),
};
const kind = z.enum(["REGIONAL", "INTERCITY"]);
const id = z.string().min(1);

const addressPart = (max: number) =>
  z.string().trim().max(max, "Adresse trop longue").nullable().transform((text) => text || null).optional();

/** Partenaire de destination : son point de retrait dans une ville. */
const depot = {
  /** Texte libre : anciennes versions et partenaires sans adresse détaillée. */
  address: z.string().trim().max(400, "Adresse trop longue").optional(),
  commune: addressPart(80),
  quartier: addressPart(80),
  avenue: addressPart(120),
  parcelle: addressPart(60),
  phone: z.string().trim().max(30).nullable().transform((text) => text || null),
  lat: z.number().min(-90).max(90).nullable(),
  lng: z.number().min(-180).max(180).nullable(),
};

const createSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("provider"), ...provider, phone: provider.phone.default(null), note: provider.note.default(null) }),
  z.object({
    type: z.literal("route"),
    fromCityId: id,
    /** Null avec `toAll` : toutes les autres villes du pays. */
    toCityId: id.nullable().default(null),
    toAll: z.boolean().default(false),
    kind,
    bothWays: z.boolean().default(false),
    rates: z.array(rateSchema).max(10).default([]),
  }),
  z.object({ type: z.literal("rate"), routeId: id, rate: rateSchema }),
  z.object({ type: z.literal("rates"), routeId: id, rates: z.array(rateSchema).min(1).max(10) }),
  z.object({ type: z.literal("partner"), companyId: id, cityId: id, ...depot }),
]);

const patchSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("provider"), id, ...z.object({ ...provider, isActive: z.boolean() }).partial().shape }),
  z.object({ type: z.literal("route"), id, kind: kind.optional(), isActive: z.boolean().optional() }),
  z.object({ type: z.literal("rate"), id, rate: z.object(rateFields).partial() }),
  z.object({ type: z.literal("default"), mode, pricePerKgCents: price, currency }),
  z.object({ type: z.literal("partner"), id, ...z.object({ ...depot, isActive: z.boolean() }).partial().shape }),
]);

async function admin() {
  const session = await getSession();
  if (!session) return { denied: NextResponse.json({ error: "Non authentifié" }, { status: 401 }) };
  const access = await requirePlatformDeliveryAdmin(session.user.id);
  if (!access.ok) return { denied: NextResponse.json({ error: access.error }, { status: access.status }) };
  return { userId: session.user.id };
}

function failure(error: unknown) {
  if (error instanceof TransportError) return NextResponse.json({ error: error.message }, { status: error.status });
  if (error instanceof z.ZodError) {
    return NextResponse.json({ error: error.issues[0]?.message ?? "Données invalides" }, { status: 400 });
  }
  if (error instanceof SyntaxError) return NextResponse.json({ error: "JSON invalide" }, { status: 400 });
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === "P2002") return NextResponse.json({ error: "Existe déjà" }, { status: 409 });
    if (error.code === "P2025") return NextResponse.json({ error: "Introuvable" }, { status: 404 });
  }
  throw error;
}

type AddressInput = {
  address?: string;
  commune?: string | null;
  quartier?: string | null;
  avenue?: string | null;
  parcelle?: string | null;
};

/** Adresse affichée : composée à partir du détail s'il est saisi, sinon le texte libre. */
function depotAddress(city: string, input: AddressInput) {
  const commune = input.commune ?? "";
  const quartier = input.quartier ?? "";
  const avenue = input.avenue ?? "";
  const parcelle = input.parcelle ?? "";
  const line =
    commune || quartier || avenue || parcelle
      ? composeAddress({ city, commune, quartier, avenue, parcelle })
      : (input.address ?? "");
  if (line.length < 5) throw new TransportError(400, "Indiquez l'adresse du point de retrait");
  return line;
}

/** Une position donnée doit être dans la ville : elle sert au prix des livraisons à domicile. */
async function checkPosition(cityId: string, lat?: number | null, lng?: number | null) {
  if (lat == null && lng == null) return;
  if (lat == null || lng == null) throw new TransportError(400, "Position incomplète : latitude et longitude");
  const city = await prisma.city.findUnique({ where: { id: cityId }, select: { name: true, lat: true, lng: true } });
  if (city && kmBetween(city, { lat, lng }) > CITY_MAX_REACH_KM) {
    throw new TransportError(400, `Cette position n'est pas à ${city.name}`);
  }
}

/** Routes et partenaires par page ; transporteurs, tarifs généraux et sociétés tiennent en une fois. */
const PAGE_SIZE = 10;

/** Comme la recherche à l'écran : sans accent, majuscule ni ponctuation. */
const searchKey = (text: string) =>
  text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

/** Null : paramètre absent, tout est renvoyé (applications pas encore à jour). */
function pageParam(value: string | null) {
  if (value === null) return null;
  const page = Number(value);
  return Number.isInteger(page) && page > 0 ? page : 1;
}

/** La page demandée, ramenée à la dernière si la liste a raccourci. */
const clampPage = (page: number, total: number) => Math.min(page, Math.max(1, Math.ceil(total / PAGE_SIZE)));

const ROUTE_ORDER = [{ fromCity: { name: "asc" } }, { toCity: { name: "asc" } }] satisfies Prisma.TransportRouteOrderByWithRelationInput[];

/** Les routes de la page demandée ; `search` porte sur les deux noms de ville. */
async function pickRoutes(wanted: number, search: string) {
  const all = await prisma.transportRoute.findMany({
    select: { id: true, fromCity: { select: { name: true } }, toCity: { select: { name: true } } },
    orderBy: ROUTE_ORDER,
  });
  const key = searchKey(search);
  const found = key ? all.filter((r) => searchKey(`${r.fromCity.name} ${r.toCity.name}`).includes(key)) : all;
  const page = clampPage(wanted, found.length);
  return {
    ids: found.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE).map((r) => r.id),
    page,
    total: found.length,
    count: all.length,
  };
}

/**
 * GET — transporteurs, routes avec leurs tarifs, partenaires, tarifs généraux
 * (éléments désactivés compris). `?routesPage=`, `?partnersPage=` et `?q=` :
 * une page à la fois.
 */
export async function GET(req: Request) {
  const access = await admin();
  if (access.denied) return access.denied;
  const params = new URL(req.url).searchParams;
  const routesWanted = pageParam(params.get("routesPage"));
  const partnersWanted = pageParam(params.get("partnersPage"));
  const picked = routesWanted ? await withDbRetry(() => pickRoutes(routesWanted, params.get("q") ?? "")) : null;
  const partnersTotal = partnersWanted ? await withDbRetry(() => prisma.destinationPartner.count()) : 0;
  const partnersPage = partnersWanted ? clampPage(partnersWanted, partnersTotal) : null;
  const city = { select: { id: true, name: true, countryIso: true, lat: true, lng: true, isActive: true } };
  const [providers, routes, defaults, partners, companies] = await withDbRetry(() =>
    Promise.all([
      prisma.transportProvider.findMany({ orderBy: { name: "asc" } }),
      prisma.transportRoute.findMany({
        where: picked ? { id: { in: picked.ids } } : undefined,
        include: { fromCity: city, toCity: city, rates: { orderBy: [{ mode: "asc" }, { createdAt: "asc" }] } },
        orderBy: ROUTE_ORDER,
      }),
      prisma.transportModeDefault.findMany({ orderBy: { mode: "asc" } }),
      prisma.destinationPartner.findMany({
        include: {
          city: { select: { id: true, name: true, _count: { select: { zones: { where: { isActive: true } } } } } },
          company: {
            select: {
              legalName: true,
              isActive: true,
              _count: { select: { couriers: { where: { archivedAt: null } }, members: true } },
            },
          },
        },
        orderBy: [{ city: { name: "asc" } }, { createdAt: "asc" }],
        ...(partnersPage ? { skip: (partnersPage - 1) * PAGE_SIZE, take: PAGE_SIZE } : {}),
      }),
      prisma.courierCompany.findMany({
        where: { isActive: true, endedAt: null },
        select: { id: true, legalName: true, phone: true, address: true },
        orderBy: { legalName: "asc" },
      }),
    ]),
  );
  return NextResponse.json({
    providers,
    routes: routes.map((route) => ({ ...route, rates: route.rates.map(rateView) })),
    // Un moyen sans tarif général enregistré est proposé « sur devis ».
    defaults: TRANSPORT_MODES.map(
      (mode) => defaults.find((row) => row.mode === mode) ?? { mode, pricePerKgCents: null, currency: "USD" },
    ),
    partners: partners.map(({ company, city: at, ...partner }) => ({
      ...partner,
      name: company.legalName,
      companyActive: company.isActive,
      couriers: company._count.couriers,
      members: company._count.members,
      city: { id: at.id, name: at.name },
      zones: at._count.zones,
    })),
    companies: companies.map(({ legalName, ...company }) => ({ ...company, name: legalName })),
    pageSize: PAGE_SIZE,
    ...(picked ? { routesPage: picked.page, routesTotal: picked.total, routesCount: picked.count } : {}),
    ...(partnersPage ? { partnersPage, partnersTotal } : {}),
  });
}

/** POST — ajoute un transporteur, une route (avec ses moyens) ou un moyen sur une route. */
export async function POST(req: Request) {
  const access = await admin();
  if (access.denied) return access.denied;
  const audit = auditFromRequest(req, access.userId, "OWNER");
  try {
    const body = createSchema.parse(await req.json());
    if (body.type === "provider") {
      const { name, modes, phone, note } = body;
      return NextResponse.json({ provider: await prisma.transportProvider.create({ data: { name, modes, phone, note } }) }, { status: 201 });
    }
    if (body.type === "route") {
      const { toCityId, toAll, ...route } = body;
      if (toAll) return NextResponse.json(await openRoutesFrom(audit, route), { status: 201 });
      if (!toCityId) throw new TransportError(400, "Choisissez la ville d'arrivée");
      return NextResponse.json(await createRoute(audit, { ...route, toCityId }), { status: 201 });
    }
    if (body.type === "partner") {
      const { companyId, cityId, commune, quartier, avenue, parcelle, phone, lat, lng } = body;
      const [company, city, existing] = await Promise.all([
        prisma.courierCompany.findFirst({ where: { id: companyId, ...OPEN_PARTNER.company }, select: { id: true } }),
        prisma.city.findFirst({ where: { id: cityId, isActive: true }, select: { name: true } }),
        prisma.destinationPartner.findUnique({ where: { companyId_cityId: { companyId, cityId } }, select: { id: true } }),
      ]);
      if (!company) throw new TransportError(400, "Partenaire inconnu ou inactif");
      if (!city) throw new TransportError(400, "Ville inconnue ou désactivée");
      if (existing) throw new TransportError(409, "Ce partenaire reçoit déjà les colis dans cette ville : modifiez-le");
      await checkPosition(cityId, lat, lng);
      const partner = await prisma.destinationPartner.create({
        data: { companyId, cityId, address: depotAddress(city.name, body), commune, quartier, avenue, parcelle, phone, lat, lng },
      });
      return NextResponse.json({ partner }, { status: 201 });
    }
    if (body.type === "rates") {
      const rates = await createRates(audit, body.routeId, body.rates);
      return NextResponse.json({ rates: rates.map(rateView) }, { status: 201 });
    }
    return NextResponse.json({ rate: rateView(await createRate(audit, body.routeId, body.rate)) }, { status: 201 });
  } catch (error) {
    return failure(error);
  }
}

/** PATCH — modifie ou désactive. Rien n'est supprimé : les expéditions passées y resteront liées. */
export async function PATCH(req: Request) {
  const access = await admin();
  if (access.denied) return access.denied;
  const audit = auditFromRequest(req, access.userId, "OWNER");
  try {
    const body = patchSchema.parse(await req.json());
    if (body.type === "rate") return NextResponse.json({ rate: rateView(await updateRate(audit, body.id, body.rate)) });
    if (body.type === "default") {
      const { mode, pricePerKgCents, currency } = body;
      const saved = await prisma.$transaction(async (tx) => {
        const before = await tx.transportModeDefault.findUnique({ where: { mode } });
        const after = { pricePerKgCents, currency };
        await writeAudit(tx, {
          ...audit,
          action: "TRANSPORT_DEFAULT_UPDATED",
          detail: { mode, before: before && { pricePerKgCents: before.pricePerKgCents, currency: before.currency }, after },
        });
        return tx.transportModeDefault.upsert({ where: { mode }, create: { mode, ...after }, update: after });
      });
      return NextResponse.json({ default: saved });
    }
    if (body.type === "route") {
      const route = await prisma.transportRoute.findUnique({ where: { id: body.id }, select: { kind: true } });
      if (!route) throw new TransportError(404, "Route introuvable");
      if (body.kind && route.kind === "INTERNATIONAL") throw new TransportError(400, "Une route entre deux pays est toujours internationale");
      return NextResponse.json({
        route: await prisma.transportRoute.update({ where: { id: body.id }, data: { kind: body.kind, isActive: body.isActive } }),
      });
    }
    if (body.type === "partner") {
      const { id, address, commune, quartier, avenue, parcelle, phone, lat, lng, isActive } = body;
      const partner = await prisma.destinationPartner.findUnique({
        where: { id },
        select: { cityId: true, address: true, city: { select: { name: true } } },
      });
      if (!partner) throw new TransportError(404, "Partenaire introuvable");
      await checkPosition(partner.cityId, lat, lng);
      const detailed = [commune, quartier, avenue, parcelle].some((part) => part !== undefined);
      let place = {};
      if (detailed) {
        const line = depotAddress(partner.city.name, { ...body, address: address ?? partner.address });
        place = { address: line, commune, quartier, avenue, parcelle };
      } else if (address !== undefined && address !== partner.address) {
        // Ancienne version : texte libre, l'adresse détaillée ne le décrit plus.
        const line = depotAddress(partner.city.name, { address });
        place = { address: line, commune: null, quartier: null, avenue: null, parcelle: null };
      }
      return NextResponse.json({
        partner: await prisma.destinationPartner.update({ where: { id }, data: { ...place, phone, lat, lng, isActive } }),
      });
    }
    const { name, modes, phone, note, isActive } = body;
    if (modes) {
      const used = await prisma.transportRate.findFirst({
        where: { providerId: body.id, isActive: true, mode: { notIn: modes } },
        select: { mode: true },
      });
      if (used) throw new TransportError(409, `Ce transporteur a encore un tarif ${MODE_LABEL[used.mode]} actif : désactivez-le d'abord`);
    }
    return NextResponse.json({
      provider: await prisma.transportProvider.update({ where: { id: body.id }, data: { name, modes, phone, note, isActive } }),
    });
  } catch (error) {
    return failure(error);
  }
}
