import { NextResponse } from "next/server";
import { z } from "zod";
import { requirePlatform, settleLoss } from "@/lib/delivery/loss";
import { jsonError, peopleRoute, readJson } from "@/lib/people/http";

type Ctx = { params: Promise<{ id: string }> };

const schema = z.union([
  z.object({ action: z.literal("advance") }),
  z.object({ reference: z.string().trim().min(3, "Indiquez la référence du paiement").max(120) }),
]);

/** POST — facture payée hors application, ou payée par Kwetu Shop (société suspendue). */
export function POST(req: Request, ctx: Ctx) {
  return peopleRoute("write", async (userId) => {
    await requirePlatform(userId);
    const { id } = await ctx.params;
    const body = schema.parse(await readJson(req));
    const result = await settleLoss(id, "action" in body ? { platform: true } : { reference: body.reference });
    if (result === "SKIPPED") return jsonError(409, "Ce dossier est déjà réglé");
    if (result === "INVOICED") {
      return jsonError(409, "Le prix a augmenté : la facture a été mise à jour");
    }
    return NextResponse.json({ result });
  });
}
