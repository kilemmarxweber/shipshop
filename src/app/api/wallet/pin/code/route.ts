import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/session";
import { sendPinCode } from "@/lib/security/contact-proof";

const schema = z.object({ purpose: z.enum(["create", "reset"]) });

/** POST — code pour créer (compte sans mot de passe) ou réinitialiser le PIN. */
export async function POST(req: Request) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Demande invalide" }, { status: 400 });
  return sendPinCode(session.user.id, parsed.data.purpose);
}
