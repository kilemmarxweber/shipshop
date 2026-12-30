import { NextResponse } from "next/server";
import { z } from "zod";
import { businessErrorResponse, REVIEW_ACTIONS, reviewBusiness } from "@/lib/business/business.server";
import { assertChipShopOwner } from "@/lib/kyc";
import { getSession } from "@/lib/session";

const schema = z.object({
  action: z.enum(REVIEW_ACTIONS),
  note: z.string().max(500).optional().nullable(),
});

/** Valider (le Business ouvre) ou refuser (motif montré au vendeur). */
export async function POST(req: Request, ctx: { params: Promise<{ shopId: string }> }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  const { isOwner } = await assertChipShopOwner(session.user.id);
  if (!isOwner) {
    return NextResponse.json({ error: "Réservé à l'owner ou à un admin Kwetu Shop" }, { status: 403 });
  }
  try {
    const { shopId } = await ctx.params;
    const body = schema.parse(await req.json());
    const shop = await reviewBusiness({ shopId, reviewerId: session.user.id, action: body.action, note: body.note });
    return NextResponse.json({ shop });
  } catch (cause) {
    const known = businessErrorResponse(cause);
    if (known) return known;
    return NextResponse.json({ error: cause instanceof Error ? cause.message : "Revue impossible" }, { status: 400 });
  }
}
