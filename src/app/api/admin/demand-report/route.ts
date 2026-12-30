import { NextResponse } from "next/server";
import { loadDemandReport } from "@/lib/demand-report/load";
import { assertChipShopOwner } from "@/lib/kyc";
import { reportRange } from "@/lib/reports";
import { getSession } from "@/lib/session";

/**
 * Rapport de la demande — réservé au propriétaire de la plateforme
 * (pas aux admins) : produits les plus aimés / commandés / achetés, prix
 * normal ou ShipDeal, objectifs des boosts, pubs et challenges.
 * GET ?period=7d|30d|90d|all, ou ?period=day&day=2026-12-29&tz=-60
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

  const range = reportRange(new URL(req.url).searchParams);
  try {
    const report = await loadDemandReport(range);
    return NextResponse.json(
      {
        period: range.period,
        periodLabel: range.label,
        from: range.from?.toISOString() ?? null,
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
