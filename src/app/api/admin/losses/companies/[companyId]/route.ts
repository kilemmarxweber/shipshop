import { NextResponse } from "next/server";
import { z } from "zod";
import { reinstateCompany, requirePlatform } from "@/lib/delivery/loss";
import { peopleRoute, readJson } from "@/lib/people/http";

type Ctx = { params: Promise<{ companyId: string }> };

const schema = z.object({
  /** Absente : la somme est prise sur le portefeuille de la société. */
  reference: z.string().trim().min(3, "Indiquez la référence du paiement").max(120).optional(),
});

/** POST — la société a remboursé l'avance et l'amende : elle reprend. */
export function POST(req: Request, ctx: Ctx) {
  return peopleRoute("write", async (userId) => {
    await requirePlatform(userId);
    const { companyId } = await ctx.params;
    const { reference } = schema.parse(await readJson(req));
    await reinstateCompany(companyId, reference ?? null, userId);
    return NextResponse.json({ ok: true });
  });
}
