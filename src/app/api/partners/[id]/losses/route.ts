import { NextResponse } from "next/server";
import { z } from "zod";
import { declareLoss, listLossClaims, lossDebts, lossEligibleOrders, LOSS_TYPES } from "@/lib/delivery/loss";
import { partnerAccess } from "@/lib/people/access";
import { jsonError, peopleRoute, readJson } from "@/lib/people/http";
import { prisma, withDbRetry } from "@/lib/prisma";

type Ctx = { params: Promise<{ id: string }> };

const declareSchema = z.object({
  orderId: z.string().min(1),
  type: z.enum(LOSS_TYPES),
  note: z.string().trim().min(3, "Décrivez ce qui s'est passé").max(500),
});

/** GET — dossiers de perte de la société, colis déclarables, sociétés à qui céder. */
export function GET(_req: Request, ctx: Ctx) {
  return peopleRoute("read", async (userId) => {
    const { id } = await ctx.params;
    const access = await partnerAccess(userId, id);
    if (!access.ok) return jsonError(access.status, access.error);
    const canDeclare = Boolean(access.memberRole);
    const [claims, debts, orders, companies] = await Promise.all([
      listLossClaims(id),
      lossDebts(id),
      canDeclare ? lossEligibleOrders(id) : [],
      withDbRetry(() =>
        prisma.courierCompany.findMany({
          where: { id: { not: id }, isActive: true, suspendedAt: null, endedAt: null },
          select: { id: true, legalName: true },
          orderBy: { legalName: "asc" },
        }),
      ),
    ]);
    return NextResponse.json({ claims, debts, orders, canDeclare, companies });
  });
}

/** POST — la société déclare un colis perdu ou abîmé. */
export function POST(req: Request, ctx: Ctx) {
  return peopleRoute("write", async (userId) => {
    const { id } = await ctx.params;
    const body = declareSchema.parse(await readJson(req));
    const claim = await declareLoss({ userId, companyId: id, ...body });
    return NextResponse.json({ claim });
  });
}
