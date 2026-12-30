import { NextResponse } from "next/server";
import { updateBusinessType, updateTypeSchema } from "@/lib/business/admin.server";
import { businessErrorResponse } from "@/lib/business/business.server";
import { assertChipShopOwner } from "@/lib/kyc";
import { getSession } from "@/lib/session";

/** Nom, icône, champs, vérification, activation d'un type. */
export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  const { isOwner } = await assertChipShopOwner(session.user.id);
  if (!isOwner) {
    return NextResponse.json({ error: "Réservé à l'owner ou à un admin Kwetu Shop" }, { status: 403 });
  }
  try {
    const { id } = await ctx.params;
    const body = updateTypeSchema.parse(await req.json());
    return NextResponse.json({ type: await updateBusinessType(id, body) });
  } catch (cause) {
    const known = businessErrorResponse(cause);
    if (known) return known;
    return NextResponse.json({ error: cause instanceof Error ? cause.message : "Type invalide" }, { status: 400 });
  }
}
