import { NextResponse } from "next/server";
import { sendContactCode } from "@/lib/security/contact-proof";
import { getSession } from "@/lib/session";

/** POST — code pour changer ses coordonnées (compte sans mot de passe). */
export async function POST() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  return sendContactCode(session.user.id);
}
