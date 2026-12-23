import { NextResponse } from "next/server";
import { loadDemandReport } from "@/lib/demand-report/load";
import { assertChipShopOwner } from "@/lib/kyc";
import { parsePeriod, periodLabel, periodStart } from "@/lib/reports";
import { getSession } from "@/lib/session";

/**
 * Rapport de la demande — réservé au propriétaire de la plateforme
 * (pas aux admins) : produits les plus aimés / commandés / achetés, prix
 * normal ou ShipDeal, objectifs des boosts, pubs et challenges.
 * GET ?period=7d|30d|90d|all
 */
export async function GET(req: Request) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }
  const { isPlatformOwner } = await assertChipShopOwner(session.user.id);
  if (!isPlatformOwner) {
    return NextResponse.json(
      { error: "Réservé au propriétaire de la plateforme" },
      { status: 403 },
    );
  }

  const period = parsePeriod(new URL(req.url).searchParams.get("period"));
  const from = periodStart(period);
  try {
    const report = await loadDemandReport(from);
    return NextResponse.json(
      {
        period,
        periodLabel: periodLabel(period),
        from: from?.toISOString() ?? null,
        generatedAt: new Date().toISOString(),
        ...report,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    console.error("[demand-report]", error);
    return NextResponse.json({ error: "Rapport indisponible" }, { status: 500 });
  }
}
