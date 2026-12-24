import { NextResponse } from "next/server";
import { listLossClaims, requirePlatform } from "@/lib/delivery/loss";
import { peopleRoute } from "@/lib/people/http";

/** GET — tous les dossiers de perte (archive et contrôle ShipShop). */
export function GET() {
  return peopleRoute("read", async (userId) => {
    await requirePlatform(userId);
    return NextResponse.json({ claims: await listLossClaims(null) });
  });
}
