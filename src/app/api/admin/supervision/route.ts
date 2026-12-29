/** Supervision des sociétés de livraison (équipe Kwetu Shop). */
import { NextResponse } from "next/server";
import { z } from "zod";
import { assertChipShopOwner } from "@/lib/kyc";
import { jsonError, peopleRoute, readJson } from "@/lib/people/http";
import { prisma, withDbRetry } from "@/lib/prisma";
import { COMPLAINT_STATUSES, type ComplaintStatus } from "@/lib/supervision/rules";
import {
  closeIncident,
  complaintDossier,
  decideContest,
  listActions,
  listComplaints,
  listIncidents,
  moveComplaint,
  recordAction,
  requestFromPartner,
  supervisionSettings,
} from "@/lib/supervision/service";
import { supervisionDashboard } from "@/lib/supervision/stats";

const note = z.string().trim().max(1000);
const minutes = z.number().int().min(0).max(1440);
const body = z.discriminatedUnion("op", [
  z.object({ op: z.literal("complaint"), id: z.string(), status: z.enum(Object.keys(COMPLAINT_STATUSES) as [ComplaintStatus, ...ComplaintStatus[]]), note }),
  z.object({ op: z.literal("request"), kind: z.enum(["EXPLANATION_REQUEST", "PLAN_REQUEST", "WARNING", "NOTE"]), companyId: z.string(), reason: note }),
  z.object({ op: z.literal("closeIncident"), id: z.string(), note }),
  z.object({ op: z.literal("decideContest"), id: z.string(), note }),
  z.object({
    op: z.literal("settings"),
    graceMinutes: minutes,
    lateAlertMinutes: minutes,
    majorLateMinutes: minutes,
    complaintEscalationHours: z.number().int().min(1).max(720),
    transferAlertMinutes: minutes,
  }),
]);

async function platformOnly(userId: string) {
  return (await assertChipShopOwner(userId)).isOwner ? null : jsonError(403, "Réservé à l'équipe Kwetu Shop", "FORBIDDEN");
}

export function GET(req: Request) {
  return peopleRoute("read", async (userId) => {
    const denied = await platformOnly(userId);
    if (denied) return denied;
    const query = new URL(req.url).searchParams;
    const tab = query.get("tab") === "closed" ? "closed" : "open";
    switch (query.get("view")) {
      case "complaints":
        return NextResponse.json({ complaints: await listComplaints(tab) });
      case "dossier":
        return NextResponse.json(await complaintDossier(query.get("id") ?? ""));
      case "incidents":
        return NextResponse.json({ incidents: await listIncidents(tab) });
      case "actions":
        return NextResponse.json({ actions: await listActions() });
      case "settings":
        return NextResponse.json({ settings: await supervisionSettings() });
      default: {
        const days = Math.min(366, Math.max(1, Number(query.get("days")) || 30));
        const to = new Date(Date.now() + 60_000);
        const companies = await withDbRetry(() =>
          prisma.courierCompany.findMany({ orderBy: { legalName: "asc" }, select: { id: true, legalName: true } }),
        );
        return NextResponse.json({
          ...(await supervisionDashboard({ from: new Date(to.getTime() - days * 86_400_000), to })),
          partners: companies.map((c) => ({ id: c.id, name: c.legalName })),
        });
      }
    }
  });
}

export function POST(req: Request) {
  return peopleRoute("write", async (userId) => {
    const denied = await platformOnly(userId);
    if (denied) return denied;
    const input = body.parse(await readJson(req));
    switch (input.op) {
      case "complaint":
        await moveComplaint(userId, input.id, input.status, input.note);
        break;
      case "request":
        await requestFromPartner(userId, input.kind, { companyId: input.companyId, reason: input.reason });
        break;
      case "closeIncident":
        await closeIncident(userId, input.id, input.note);
        break;
      case "decideContest":
        await decideContest(userId, input.id, input.note);
        break;
      case "settings": {
        // eslint-disable-next-line @typescript-eslint/no-unused-vars
        const { op: _op, ...data } = input;
        await withDbRetry(() => prisma.deliverySupervisionSetting.update({ where: { id: "default" }, data }));
        await recordAction({ kind: "SETTINGS", reason: "Seuils de supervision modifiés", actorUserId: userId, details: data });
        break;
      }
    }
    return NextResponse.json({ ok: true });
  });
}
