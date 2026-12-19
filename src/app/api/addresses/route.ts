import { NextResponse } from "next/server";
import { AddressError, addressSchema, listAddresses, saveAddress } from "@/lib/geo/addresses";
import { getSession } from "@/lib/session";

/** Adresses de livraison du client connecté. */
export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  return NextResponse.json({ addresses: await listAddresses(session.user.id) });
}

export async function POST(req: Request) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  const body = addressSchema.safeParse(await req.json().catch(() => null));
  if (!body.success) {
    return NextResponse.json({ error: body.error.issues[0]?.message ?? "Adresse invalide" }, { status: 400 });
  }
  try {
    const address = await saveAddress(session.user.id, body.data);
    return NextResponse.json({ address }, { status: 201 });
  } catch (error) {
    if (error instanceof AddressError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    throw error;
  }
}
