import { NextResponse } from "next/server";
import { z } from "zod";
import { requirePlatform, settleLoss } from "@/lib/delivery/loss";
import { jsonError, peopleRoute, readJson } from "@/lib/people/http";

type Ctx = { params: Promise<{ id: string }> };

const schema = z.object({
  reference: z.string().trim().min(3, "Indiquez la référence du paiement").max(120),
});

/** POST — la facture a été payée hors application : le dossier est réglé. */
export function POST(req: Request, ctx: Ctx) {
  return peopleRoute("write", async (userId) => {
    await requirePlatform(userId);
    const { id } = await ctx.params;
    const { reference } = schema.parse(await readJson(req));
    const result = await settleLoss(id, { reference });
    if (result === "SKIPPED") return jsonError(409, "Ce dossier est déjà réglé");
    if (result === "INVOICED") {
      return jsonError(409, "Le prix a augmenté : la facture a été mise à jour");
    }
    return NextResponse.json({ result });
  });
}
