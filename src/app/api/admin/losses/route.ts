import { NextResponse } from "next/server";
import { listLossClaims, lossDebts, requirePlatform } from "@/lib/delivery/loss";
import { peopleRoute } from "@/lib/people/http";

/** GET — tous les dossiers de perte (archive et contrôle Kwetu Shop). */
export function GET() {
  return peopleRoute("read", async (userId) => {
    await requirePlatform(userId);
    const [claims, debts] = await Promise.all([listLossClaims(null), lossDebts(null)]);
    return NextResponse.json({ claims, debts });
  });
}
