import { NextResponse } from "next/server";
import { AddressError, addressSchema, deleteAddress, saveAddress } from "@/lib/geo/addresses";
import { getSession } from "@/lib/session";

type Ctx = { params: Promise<{ id: string }> };

function failure(error: unknown) {
  if (error instanceof AddressError) {
    return NextResponse.json({ error: error.message }, { status: error.status });
  }
  throw error;
}

/** PUT — remplace l'adresse. Celle d'un autre compte répond 404. */
export async function PUT(req: Request, ctx: Ctx) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  const body = addressSchema.safeParse(await req.json().catch(() => null));
  if (!body.success) {
    return NextResponse.json({ error: body.error.issues[0]?.message ?? "Adresse invalide" }, { status: 400 });
  }
  try {
    return NextResponse.json({ address: await saveAddress(session.user.id, body.data, (await ctx.params).id) });
  } catch (error) {
    return failure(error);
  }
}

export async function DELETE(_req: Request, ctx: Ctx) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  try {
    await deleteAddress(session.user.id, (await ctx.params).id);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return failure(error);
  }
}
