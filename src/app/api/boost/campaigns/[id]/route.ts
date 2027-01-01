import { NextResponse } from "next/server";
import { loadBoostConfig } from "@/lib/boost/config";
import { summarizeCampaign } from "@/lib/boost/campaigns";
import { buildBoostReport, type BoostReportData } from "@/lib/boost/report";
import { assertChipShopOwner } from "@/lib/kyc";
import { prisma, withDbRetry } from "@/lib/prisma";
import { getSession } from "@/lib/session";
import { assertCanManageShop } from "@/lib/shop-access";
import { mediaCoverUrl } from "@/lib/media";

/**
 * Détail d'une campagne + rapport : figé si la campagne est terminée,
 * provisoire sinon (recalculé depuis les événements enregistrés).
 */
export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }
  const { id } = await params;
  const row = await withDbRetry(() =>
    prisma.shopBoost.findUnique({
      where: { id },
      include: {
        product: { select: { id: true, title: true, images: true } },
        report: true,
      },
    }),
  );
  if (!row) return NextResponse.json({ error: "Introuvable" }, { status: 404 });
  const access = await assertCanManageShop(session.user.id, row.shopId);
  if (!access.ok) {
    const { isOwner } = await assertChipShopOwner(session.user.id);
    if (!isOwner) return NextResponse.json({ error: "Accès refusé" }, { status: 403 });
  }
  const cfg = await loadBoostConfig();
  const now = new Date();
  const report: BoostReportData | null =
    (row.report?.data as BoostReportData | undefined) ??
    (await buildBoostReport(row.id, { now, cfg }));
  return NextResponse.json({
    campaign: {
      ...summarizeCampaign(row, cfg, now),
      product: {
        id: row.product.id,
        title: row.product.title,
        image: mediaCoverUrl(row.product.images),
      },
      hasReport: Boolean(row.report),
    },
    report,
    reportFrozenAt: row.report?.generatedAt.toISOString() ?? null,
  });
}
