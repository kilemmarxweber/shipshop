import { NextResponse } from "next/server";
import { listVerifications, VERIFICATION_FILTERS } from "@/lib/business/admin.server";
import { assertChipShopOwner } from "@/lib/kyc";
import { getSession } from "@/lib/session";

/** Business à vérifier (par défaut), refusés ou validés. */
export async function GET(req: Request) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  const { isOwner } = await assertChipShopOwner(session.user.id);
  if (!isOwner) {
    return NextResponse.json({ error: "Réservé à l'owner ou à un admin Kuetu Shop" }, { status: 403 });
  }
  const raw = new URL(req.url).searchParams.get("status") ?? "PENDING";
  const status = (VERIFICATION_FILTERS as readonly string[]).includes(raw)
    ? (raw as (typeof VERIFICATION_FILTERS)[number])
    : "PENDING";
  return NextResponse.json({ status, shops: await listVerifications(status) });
}
