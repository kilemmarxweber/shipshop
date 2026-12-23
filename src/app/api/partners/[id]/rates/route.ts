import { NextResponse } from "next/server";
import { z } from "zod";
import { partnerAccess } from "@/lib/people/access";
import { jsonError, peopleRoute, readJson } from "@/lib/people/http";
import { prisma, withDbRetry } from "@/lib/prisma";

type Ctx = { params: Promise<{ id: string }> };

const putSchema = z.object({
  rates: z
    .array(
      z.object({
        cityId: z.string().min(1),
        /** Prise en charge et prix au km, en cents USD. */
        baseCents: z.number().int().min(0).max(1_000_000),
        ratePerKmCents: z.number().int().min(0).max(100_000),
      }),
    )
    .max(100),
});

/** Grille de la société + villes où un tarif peut être fixé (celles qui ont des zones). */
async function grid(companyId: string) {
  const [rates, cities] = await Promise.all([
    withDbRetry(() =>
      prisma.companyDeliveryRate.findMany({
        where: { companyId },
        select: { cityId: true, baseCents: true, ratePerKmCents: true },
      }),
    ),
    withDbRetry(() =>
      prisma.city.findMany({
        where: { zones: { some: { isActive: true } } },
        select: { id: true, name: true },
        orderBy: { name: "asc" },
      }),
    ),
  ]);
  return { rates, cities };
}

export function GET(_req: Request, ctx: Ctx) {
  return peopleRoute("read", async (userId) => {
    const { id } = await ctx.params;
    const access = await partnerAccess(userId, id);
    if (!access.ok) return jsonError(access.status, access.error);
    return NextResponse.json(await grid(id));
  });
}

/** Remplace toute la grille. S'applique aux nouveaux achats seulement. */
export function PUT(req: Request, ctx: Ctx) {
  return peopleRoute("write", async (userId) => {
    const { id } = await ctx.params;
    const access = await partnerAccess(userId, id);
    if (!access.ok) return jsonError(access.status, access.error);
    const parsed = putSchema.safeParse(await readJson(req));
    if (!parsed.success) return jsonError(400, "Tarif invalide");
    const rates = [...new Map(parsed.data.rates.map((r) => [r.cityId, r])).values()].filter(
      (r) => r.baseCents + r.ratePerKmCents > 0,
    );
    const known = await prisma.city.count({ where: { id: { in: rates.map((r) => r.cityId) } } });
    if (known !== rates.length) return jsonError(400, "Ville inconnue");
    await prisma.$transaction([
      prisma.companyDeliveryRate.deleteMany({ where: { companyId: id } }),
      prisma.companyDeliveryRate.createMany({ data: rates.map((r) => ({ ...r, companyId: id })) }),
    ]);
    return NextResponse.json(await grid(id));
  });
}
