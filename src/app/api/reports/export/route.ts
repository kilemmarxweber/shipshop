import { NextResponse } from "next/server";
import { TX_TYPES, type TxState, type TxType } from "@/lib/admin-transactions/list";
import { assertChipShopOwner } from "@/lib/kyc";
import { buildDemandExport } from "@/lib/report-export/demand";
import { formatDate, type ReportDoc } from "@/lib/report-export/doc";
import { toHtml } from "@/lib/report-export/html";
import { buildPaymentsReport, buildTransactionsReport } from "@/lib/report-export/money";
import { buildPlatformReport } from "@/lib/report-export/platform";
import { buildSellerReport } from "@/lib/report-export/seller";
import { toXlsx } from "@/lib/report-export/xlsx";
import { safeFileName } from "@/lib/export-doc";
import { reportRange, resolveReportScope } from "@/lib/reports";
import { getSession } from "@/lib/session";

const REPORTS = ["seller", "platform", "demand", "payments", "transactions"] as const;
type ReportName = (typeof REPORTS)[number];

/** Décalage de Kinshasa, si l'appareil n'envoie pas le sien. */
const DEFAULT_TZ = -60;

function deviceTz(params: URLSearchParams) {
  const raw = params.get("tz");
  const tz = Number(raw);
  return raw && Number.isInteger(tz) && Math.abs(tz) <= 840 ? tz : DEFAULT_TZ;
}

/** « 2026-12-30 » : minuit de ce jour chez l'utilisateur, `plus` jours plus tard. */
function dayStart(raw: string | null, tz: number, plus = 0) {
  if (!raw || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) return null;
  const midnight = new Date(`${raw}T00:00:00Z`);
  if (Number.isNaN(midnight.getTime())) return null;
  return new Date(midnight.getTime() + plus * 86_400_000 + tz * 60_000);
}

/** La période du suivi des transactions : une durée, ou des dates choisies. */
function transactionRange(params: URLSearchParams, tz: number) {
  const chosen = { from: dayStart(params.get("from"), tz), to: dayStart(params.get("to"), tz, 1) };
  if (chosen.from || chosen.to) {
    const shown = (raw: string | null) => (raw ? raw.split("-").reverse().join("-") : "");
    const label = chosen.from
      ? chosen.to
        ? `du ${shown(params.get("from"))} au ${shown(params.get("to"))}`
        : `depuis le ${shown(params.get("from"))}`
      : `jusqu’au ${shown(params.get("to"))}`;
    return { ...chosen, label };
  }
  if (params.get("period") === "today") {
    const today = formatDate(new Date(), tz).slice(0, 10).split("/").reverse().join("-");
    return { from: dayStart(today, tz), to: null, label: "Aujourd’hui" };
  }
  const range = reportRange(params);
  return { from: range.from, to: range.to, label: range.label };
}

async function build(report: ReportName, params: URLSearchParams, userId: string, tz: number) {
  if (report === "seller") {
    const scope = await resolveReportScope(userId);
    const shopId = params.get("shopId");
    const shops = shopId ? scope.shops.filter((shop) => shop.id === shopId) : scope.shops;
    if (!shops.length) return null;
    return buildSellerReport({ shops, range: reportRange(params), tz });
  }

  // Tous les autres rapports portent sur la plateforme entière.
  const { isOwner } = await assertChipShopOwner(userId);
  if (!isOwner) return null;

  if (report === "platform") {
    return buildPlatformReport({ range: reportRange(params), kind: params.get("kind"), tz });
  }
  if (report === "demand") return buildDemandExport({ range: reportRange(params), tz });
  if (report === "payments") {
    return buildPaymentsReport({
      range: reportRange(params),
      group: params.get("group") ?? "",
      q: params.get("q") ?? "",
      tz,
    });
  }
  const type = (TX_TYPES as readonly string[]).includes(params.get("type") ?? "")
    ? (params.get("type") as TxType)
    : "all";
  const state = ["pending", "done", "failed"].includes(params.get("state") ?? "")
    ? (params.get("state") as TxState)
    : "all";
  return buildTransactionsReport({
    ...transactionRange(params, tz),
    type,
    state,
    shopId: params.get("shopId") || null,
    tz,
  });
}

/**
 * Exporte un rapport : `report=seller|platform|demand|payments|transactions`,
 * `format=xlsx|pdf`, et la période comme à l'écran. La réponse est toujours en
 * JSON (le classeur en base64, ou la page à imprimer), pour que le site et
 * l'application la demandent de la même façon, avec leur session.
 */
export async function GET(req: Request) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }
  const params = new URL(req.url).searchParams;
  const report = params.get("report") as ReportName;
  const format = params.get("format");
  if (!REPORTS.includes(report) || (format !== "xlsx" && format !== "pdf")) {
    return NextResponse.json({ error: "Rapport inconnu" }, { status: 400 });
  }

  try {
    const doc: ReportDoc | null = await build(report, params, session.user.id, deviceTz(params));
    if (!doc) return NextResponse.json({ error: "Accès refusé" }, { status: 403 });
    // Assez long pour garder la période entière : « …-du-18-dec.-2026-au-22-dec.-2026 ».
    const fileName = safeFileName(doc.fileName, 110);
    return NextResponse.json(
      format === "xlsx"
        ? { fileName: `${fileName}.xlsx`, xlsx: Buffer.from(toXlsx(doc)).toString("base64") }
        : { fileName: `${fileName}.pdf`, html: toHtml({ ...doc, fileName }) },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (error) {
    console.error("[report-export]", error);
    return NextResponse.json({ error: "Export impossible pour le moment." }, { status: 500 });
  }
}
