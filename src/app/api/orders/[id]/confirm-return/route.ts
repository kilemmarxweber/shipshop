import { NextResponse } from "next/server";
import { confirmReturn, DeliveryError } from "@/lib/delivery/service";
import { getSession } from "@/lib/session";

/** La boutique (ou le point de retrait) confirme qu'elle a repris le colis. */
export async function POST(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  const { id } = await ctx.params;
  try {
    return NextResponse.json({ ok: true, ...(await confirmReturn(session.user.id, id)) });
  } catch (error) {
    if (error instanceof DeliveryError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error("[confirm return]", error);
    return NextResponse.json({ error: "Confirmation impossible" }, { status: 500 });
  }
}
