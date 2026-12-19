import { NextResponse } from "next/server";
import { z } from "zod";
import { Prisma } from "@/generated/prisma/client";
import { requirePlatformDeliveryAdmin } from "@/lib/delivery-access";
import { PROVINCE_ID } from "@/lib/geo/place-search";
import { cityIdFor } from "@/lib/geo/referential";
import { geoSlug } from "@/lib/kinshasa-geo";
import { prisma, withDbRetry } from "@/lib/prisma";
import { getSession } from "@/lib/session";

const name = z.string().trim().min(2).max(80);
const lat = z.number().min(-90).max(90);
const lng = z.number().min(-180).max(180);
const iso2 = z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/, "Code pays ISO à 2 lettres");
const timezone = z.string().refine((tz) => {
  try {
    new Intl.DateTimeFormat("fr", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}, "Fuseau horaire inconnu (ex. Africa/Kinshasa)");

const createSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("country"),
    iso2,
    iso3: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/, "Code pays ISO à 3 lettres"),
    name,
    currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/, "Devise ISO à 3 lettres"),
    dialCode: z.string().trim().regex(/^\+[0-9]{1,4}$/, "Indicatif invalide (ex. +243)"),
    /** Par défaut : le premier fuseau connu du pays. */
    timezone: timezone.optional(),
  }),
  z.object({
    kind: z.literal("province"),
    id: z.string().trim().toUpperCase().regex(PROVINCE_ID, "Code ISO 3166-2 (ex. CD-KN)"),
    name,
    timezone: timezone.nullable().optional(),
  }),
  z.object({
    kind: z.literal("city"),
    countryIso: iso2,
    /** `name` sert à créer la province si elle n'existe pas encore. */
    province: z.object({ id: z.string().regex(PROVINCE_ID, "Code de province invalide"), name: name.optional() }).nullish(),
    name,
    lat,
    lng,
  }),
]);

const patchSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("country"), id: iso2, name: name.optional(), isActive: z.boolean().optional() }),
  z.object({ kind: z.literal("province"), id: z.string().min(1), name: name.optional(), timezone: timezone.nullable().optional() }),
  z.object({
    kind: z.literal("city"),
    id: z.string().min(1),
    name: name.optional(),
    lat: lat.optional(),
    lng: lng.optional(),
    isActive: z.boolean().optional(),
  }),
]);

class UnknownProvince extends Error {}

function defaultTimezone(iso: string) {
  const locale = new Intl.Locale(`und-${iso}`) as Intl.Locale & { getTimeZones?: () => string[] | undefined };
  return locale.getTimeZones?.()?.[0] ?? "UTC";
}

async function refuse() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  const access = await requirePlatformDeliveryAdmin(session.user.id);
  return access.ok ? null : NextResponse.json({ error: access.error }, { status: access.status });
}

function failure(error: unknown) {
  if (error instanceof z.ZodError) {
    return NextResponse.json({ error: error.issues[0]?.message ?? "Données invalides" }, { status: 400 });
  }
  if (error instanceof UnknownProvince) return NextResponse.json({ error: "Pays ou province inconnu" }, { status: 400 });
  if (error instanceof SyntaxError) return NextResponse.json({ error: "JSON invalide" }, { status: 400 });
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === "P2002") return NextResponse.json({ error: "Existe déjà" }, { status: 409 });
    if (error.code === "P2003") return NextResponse.json({ error: "Pays ou province inconnu" }, { status: 400 });
    if (error.code === "P2025") return NextResponse.json({ error: "Introuvable" }, { status: 404 });
  }
  throw error;
}

/** GET — référentiel complet, éléments désactivés compris. */
export async function GET() {
  const denied = await refuse();
  if (denied) return denied;
  const [countries, provinces, cities] = await withDbRetry(() =>
    Promise.all([
      prisma.country.findMany({ orderBy: { name: "asc" } }),
      prisma.province.findMany({ orderBy: { name: "asc" } }),
      prisma.city.findMany({
        orderBy: { name: "asc" },
        include: {
          _count: { select: { shops: true, zones: { where: { isActive: true } } } },
        },
      }),
    ]),
  );
  return NextResponse.json({ countries, provinces, cities });
}

/** POST — ajoute un pays, une province ou une ville. */
export async function POST(req: Request) {
  const denied = await refuse();
  if (denied) return denied;
  try {
    const body = createSchema.parse(await req.json());
    if (body.kind === "country") {
      const { iso2, iso3, name, currency, dialCode } = body;
      const timezone = body.timezone ?? defaultTimezone(iso2);
      const country = await prisma.country.create({ data: { iso2, iso3, name, currency, dialCode, timezone } });
      return NextResponse.json({ country }, { status: 201 });
    }
    if (body.kind === "province") {
      const { id, name, timezone } = body;
      const province = await prisma.province.create({ data: { id, name, timezone, countryIso: id.slice(0, 2) } });
      return NextResponse.json({ province }, { status: 201 });
    }
    const slug = geoSlug(body.name);
    if (!slug) return NextResponse.json({ error: "Nom de ville invalide" }, { status: 400 });
    const { countryIso, province } = body;
    if (province && !province.id.startsWith(`${countryIso}-`)) {
      return NextResponse.json({ error: "Cette province n'est pas dans ce pays" }, { status: 400 });
    }
    const taken = await prisma.city.findUnique({ where: { countryIso_slug: { countryIso, slug } } });
    if (taken) {
      return NextResponse.json(
        {
          error: taken.isActive
            ? `${taken.name} existe déjà dans ce pays`
            : `${taken.name} existe mais est désactivée : réactivez-la dans Zones & livreurs › Villes`,
        },
        { status: 409 },
      );
    }
    const city = await prisma.$transaction(async (tx) => {
      let provinceId: string | null = null;
      if (province) {
        // Une province déjà connue sous ce code ou ce nom est réutilisée.
        const known = await tx.province.findFirst({
          where: { countryIso, OR: [{ id: province.id }, ...(province.name ? [{ name: province.name }] : [])] },
          select: { id: true },
        });
        if (known) provinceId = known.id;
        else if (province.name) {
          provinceId = (await tx.province.create({ data: { id: province.id, countryIso, name: province.name } })).id;
        } else throw new UnknownProvince();
      }
      return tx.city.create({
        data: {
          id: cityIdFor(countryIso, body.name),
          countryIso,
          provinceId,
          name: body.name,
          slug,
          lat: body.lat,
          lng: body.lng,
        },
      });
    });
    return NextResponse.json({ city }, { status: 201 });
  } catch (error) {
    return failure(error);
  }
}

/**
 * PATCH — renomme, replace ou désactive. Rien n'est supprimé : boutiques et
 * commandes y restent rattachées. Désactiver une ville y arrête les nouvelles
 * livraisons.
 */
export async function PATCH(req: Request) {
  const denied = await refuse();
  if (denied) return denied;
  try {
    const body = patchSchema.parse(await req.json());
    if (body.kind === "country") {
      const { name, isActive } = body;
      return NextResponse.json({
        country: await prisma.country.update({ where: { iso2: body.id }, data: { name, isActive } }),
      });
    }
    if (body.kind === "province") {
      const { name, timezone } = body;
      return NextResponse.json({
        province: await prisma.province.update({ where: { id: body.id }, data: { name, timezone } }),
      });
    }
    const { name, lat, lng, isActive } = body;
    const slug = name ? geoSlug(name) : undefined;
    if (slug === "") return NextResponse.json({ error: "Nom de ville invalide" }, { status: 400 });
    return NextResponse.json({
      city: await prisma.city.update({ where: { id: body.id }, data: { name, slug, lat, lng, isActive } }),
    });
  } catch (error) {
    return failure(error);
  }
}
