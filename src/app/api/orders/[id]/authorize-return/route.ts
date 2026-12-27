import { NextResponse } from "next/server";
import { authorizeReturn, DeliveryError } from "@/lib/delivery/service";
import { getSession } from "@/lib/session";

/** La boutique (ou le point de retrait) accepte que le livreur rapporte le colis. */
export async function POST(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  const { id } = await ctx.params;
  try {
    return NextResponse.json({ ok: true, ...(await authorizeReturn(session.user.id, id)) });
  } catch (error) {
    if (error instanceof DeliveryError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error("[authorize return]", error);
    return NextResponse.json({ error: "Autorisation impossible" }, { status: 500 });
  }
}
