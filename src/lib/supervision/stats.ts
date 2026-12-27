/** Indicateurs par société, ville et livreur, à partir de l'historique des affectations. */
import { prisma, withDbRetry } from "@/lib/prisma";
import { companyNames, supervisionSettings } from "@/lib/supervision/service";
import { indicators, OPEN_COMPLAINTS, type AssignmentRow } from "@/lib/supervision/rules";

const LIMIT = 20_000;

export async function supervisionDashboard(period: { from: Date; to: Date; companyId?: string }) {
  const settings = await supervisionSettings();
  const range = { gte: period.from, lt: period.to };
  const found = await withDbRetry(() =>
    prisma.deliveryAssignment.findMany({
      where: { startedAt: range, ...(period.companyId ? { companyId: period.companyId } : {}) },
      take: LIMIT,
      orderBy: { startedAt: "desc" },
      include: { order: { select: { deliveryDueAt: true, deliveryCity: true, deliveryCommune: true } } },
    }),
  );
  const rows = found.map((row) => ({
    ...row,
    dueAt: row.order.deliveryDueAt,
    city: row.order.deliveryCity?.trim() || "Ville inconnue",
    zone: row.order.deliveryCommune?.trim() || "Commune inconnue",
  }));
  const [complaints, incidents, refusals] = await Promise.all([
    withDbRetry(() =>
      prisma.deliveryComplaint.findMany({ where: { createdAt: range }, select: { companyId: true, status: true } }),
    ),
    withDbRetry(() =>
      prisma.deliveryIncident.findMany({ where: { createdAt: range }, select: { courierId: true, resolvedAt: true } }),
    ),
    withDbRetry(() =>
      prisma.missionAssignment.findMany({ where: { startedAt: range, endReason: "REFUSED" }, select: { courierId: true } }),
    ),
  ]);
  const couriers = await withDbRetry(() =>
    prisma.courier.findMany({
      where: { id: { in: [...new Set([...rows.map((r) => r.courierId), ...incidents.flatMap((i) => i.courierId ?? [])])] } },
      select: { id: true, name: true, companyId: true },
    }),
  );
  const companyOfCourier = new Map(couriers.map((courier) => [courier.id, courier.companyId]));
  const names = await companyNames(rows.map((row) => row.companyId).concat(complaints.map((c) => c.companyId)));
  const summary = (list: AssignmentRow[]) => indicators(list, settings.majorLateMinutes, new Date());
  const group = (key: (row: (typeof rows)[number]) => string) => {
    const map = new Map<string, typeof rows>();
    for (const row of rows) map.set(key(row), [...(map.get(key(row)) ?? []), row]);
    return [...map];
  };
  const extra = (companyId: string | null) => ({
    complaints: complaints.filter((c) => c.companyId === companyId).length,
    openComplaints: complaints.filter((c) => c.companyId === companyId && (OPEN_COMPLAINTS as string[]).includes(c.status)).length,
    incidents: incidents.filter((i) => (companyOfCourier.get(i.courierId ?? "") ?? null) === companyId).length,
    refused: refusals.filter((r) => (companyOfCourier.get(r.courierId) ?? null) === companyId).length,
  });
  const companyKeys = new Set([...rows.map((r) => r.companyId ?? ""), ...complaints.map((c) => c.companyId ?? "")]);
  return {
    truncated: found.length === LIMIT,
    total: summary(rows),
    companies: [...companyKeys].map((key) => ({
      id: key || null,
      name: key ? (names.get(key) ?? "Société supprimée") : "Sans société",
      ...summary(rows.filter((r) => (r.companyId ?? "") === key)),
      ...extra(key || null),
    })),
    cities: group((row) => row.city).map(([name, list]) => ({ name, ...summary(list) })),
    zones: group((row) => row.zone).map(([name, list]) => ({ name, ...summary(list) })),
    couriers: group((row) => row.courierId).map(([id, list]) => ({
      id,
      name: list[0]!.courierName,
      company: list[0]!.companyId ? (names.get(list[0]!.companyId!) ?? null) : null,
      ...summary(list),
    })),
  };
}
