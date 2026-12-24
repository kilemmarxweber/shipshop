import { NextResponse } from "next/server";
import { z } from "zod";
import { cedeReplacement } from "@/lib/delivery/loss";
import { peopleRoute, readJson } from "@/lib/people/http";

type Ctx = { params: Promise<{ id: string; claimId: string }> };

const schema = z.object({ action: z.literal("cede"), companyId: z.string().min(1) });

/** POST — céder la livraison du remplacement à une autre société. */
export function POST(req: Request, ctx: Ctx) {
  return peopleRoute("write", async (userId) => {
    const { id, claimId } = await ctx.params;
    const body = schema.parse(await readJson(req));
    await cedeReplacement({ userId, companyId: id, claimId, targetCompanyId: body.companyId });
    return NextResponse.json({ ok: true });
  });
}
