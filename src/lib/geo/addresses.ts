import { z } from "zod";
import { CITY_SELECT, resolveCity } from "@/lib/geo/cities";
import { CITY_MAX_REACH_KM, kmBetween } from "@/lib/geo/match";
import { prisma, withDbRetry } from "@/lib/prisma";

const MAX_ADDRESSES = 10;
const text = (max: number) => z.string().trim().max(max).nullable().optional();

export const addressSchema = z
  .object({
    label: text(40),
    cityId: z.string().min(1).max(80),
    commune: text(120),
    quartier: text(120),
    avenue: text(120),
    parcelle: text(40),
    lat: z.number().min(-90).max(90).nullable().optional(),
    lng: z.number().min(-180).max(180).nullable().optional(),
    contactPhone: z.string().trim().regex(/^\+?[0-9]{8,20}$/, "Téléphone invalide").nullable().optional(),
    isDefault: z.boolean().optional(),
  })
  .refine((v) => (v.lat == null) === (v.lng == null), "Position incomplète");

export class AddressError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

const SELECT = {
  id: true, label: true, cityId: true, commune: true, quartier: true, avenue: true,
  parcelle: true, lat: true, lng: true, contactPhone: true, isDefault: true,
  city: { select: CITY_SELECT },
} as const;

export function listAddresses(userId: string) {
  return withDbRetry(() =>
    prisma.userAddress.findMany({
      where: { userId },
      orderBy: [{ isDefault: "desc" }, { createdAt: "desc" }],
      select: SELECT,
    }),
  );
}

/** Crée (sans `id`) ou remplace une adresse du client. */
export async function saveAddress(userId: string, input: z.infer<typeof addressSchema>, id?: string) {
  const city = await resolveCity({ cityId: input.cityId });
  if (!city) throw new AddressError("Ville inconnue ou désactivée");
  if (input.lat != null && input.lng != null && kmBetween({ lat: input.lat, lng: input.lng }, city) > CITY_MAX_REACH_KM) {
    throw new AddressError(`La position GPS ne correspond pas à ${city.name}`);
  }
  const { isDefault, ...fields } = input;
  const data = Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, v === "" ? null : (v ?? null)])) as Omit<
    typeof input,
    "isDefault"
  >;
  return prisma.$transaction(async (tx) => {
    // Verrou par compte : une seule adresse par défaut, même en double envoi.
    await tx.$queryRaw`SELECT "id" FROM "user" WHERE "id" = ${userId} FOR UPDATE`;
    const mine = await tx.userAddress.findMany({ where: { userId }, select: { id: true, isDefault: true } });
    const current = id ? mine.find((a) => a.id === id) : null;
    if (id && !current) throw new AddressError("Adresse introuvable", 404);
    if (!id && mine.length >= MAX_ADDRESSES) throw new AddressError(`${MAX_ADDRESSES} adresses au maximum`);
    const others = mine.filter((a) => a.id !== id);
    const makeDefault = isDefault || current?.isDefault || !others.some((a) => a.isDefault);
    if (makeDefault) {
      await tx.userAddress.updateMany({ where: { userId, isDefault: true }, data: { isDefault: false } });
    }
    return id
      ? tx.userAddress.update({ where: { id }, data: { ...data, isDefault: makeDefault }, select: SELECT })
      : tx.userAddress.create({ data: { ...data, userId, isDefault: makeDefault }, select: SELECT });
  });
}

export async function deleteAddress(userId: string, id: string) {
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "user" WHERE "id" = ${userId} FOR UPDATE`;
    const { count } = await tx.userAddress.deleteMany({ where: { id, userId } });
    if (count === 0) throw new AddressError("Adresse introuvable", 404);
    if (await tx.userAddress.findFirst({ where: { userId, isDefault: true }, select: { id: true } })) return;
    const next = await tx.userAddress.findFirst({ where: { userId }, orderBy: { createdAt: "desc" }, select: { id: true } });
    if (next) await tx.userAddress.update({ where: { id: next.id }, data: { isDefault: true } });
  });
}
