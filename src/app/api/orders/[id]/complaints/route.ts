/** Plaintes de livraison du client, à tout moment de la course. */
import { NextResponse } from "next/server";
import { z } from "zod";
import { jsonError, peopleRoute, readJson } from "@/lib/people/http";
import { COMPLAINT_REASONS, type ComplaintReason } from "@/lib/supervision/rules";
import { createComplaint, orderComplaints } from "@/lib/supervision/service";

type Ctx = { params: Promise<{ id: string }> };

const schema = z.object({
  reason: z.enum(Object.keys(COMPLAINT_REASONS) as [ComplaintReason, ...ComplaintReason[]]),
  description: z.string().trim().min(10, "Décrivez le problème (10 caractères au moins)").max(1000),
});

export function GET(_req: Request, ctx: Ctx) {
  return peopleRoute("read", async (userId) => NextResponse.json(await orderComplaints(userId, (await ctx.params).id)));
}

export function POST(req: Request, ctx: Ctx) {
  return peopleRoute("write", async (userId) => {
    const parsed = schema.safeParse(await readJson(req));
    if (!parsed.success) return jsonError(400, parsed.error.issues[0]!.message, "INVALID");
    const { id } = await ctx.params;
    await createComplaint(userId, id, parsed.data.reason, parsed.data.description);
    return NextResponse.json(await orderComplaints(userId, id), { status: 201 });
  });
}
