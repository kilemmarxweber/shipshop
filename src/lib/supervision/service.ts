/** Plaintes, interventions, incidents et réglages de la supervision. */
import type { Prisma } from "@/generated/prisma/client";
import { prisma, withDbRetry } from "@/lib/prisma";
import { PeopleError } from "@/lib/people/errors";
import { companyUserIds, platformUserIds, tell } from "@/lib/supervision/notify";
import {
  ACTION_KINDS,
  ANSWERABLE,
  canMoveComplaint,
  COMPLAINT_REASONS,
  COMPLAINT_STATUSES,
  CONTESTABLE,
  isOpenComplaint,
  OPEN_COMPLAINTS,
  type ActionKind,
  type ComplaintReason,
  type ComplaintStatus,
} from "@/lib/supervision/rules";

/** Une plainte reste possible une semaine après la remise. */
const COMPLAINT_WINDOW_MS = 7 * 86_400_000;

const fail = (message: string, status = 409, code = "SUPERVISION") => new PeopleError(message, status, code);
const ref = (orderId: string) => orderId.slice(-8).toUpperCase();

export async function supervisionSettings() {
  return withDbRetry(() =>
    prisma.deliverySupervisionSetting.upsert({ where: { id: "default" }, create: {}, update: {} }),
  );
}

async function actorName(userId: string | null) {
  if (!userId) return "Système";
  const user = await withDbRetry(() => prisma.user.findUnique({ where: { id: userId }, select: { name: true } }));
  return user?.name?.trim() || "Compte";
}

export type ActionInput = {
  kind: ActionKind;
  reason: string;
  actorUserId: string | null;
  companyId?: string | null;
  courierId?: string | null;
  orderId?: string | null;
  complaintId?: string | null;
  incidentId?: string | null;
  details?: Prisma.InputJsonValue;
};

export async function recordAction(input: ActionInput) {
  const name = await actorName(input.actorUserId);
  return withDbRetry(() =>
    prisma.supervisionAction.create({ data: { ...input, reason: input.reason.slice(0, 1000), actorName: name } }),
  );
}

// ─── Plaintes ──────────────────────────────────────────────────────

export async function orderComplaints(userId: string, orderId: string) {
  const order = await withDbRetry(() =>
    prisma.order.findUnique({ where: { id: orderId }, select: { buyerId: true, fulfillmentType: true, deliveredAt: true, status: true } }),
  );
  if (!order || order.buyerId !== userId) throw fail("Commande introuvable", 404, "NOT_FOUND");
  const rows = await withDbRetry(() =>
    prisma.deliveryComplaint.findMany({ where: { orderId }, orderBy: { createdAt: "desc" } }),
  );
  const tooLate = order.deliveredAt ? Date.now() - order.deliveredAt.getTime() > COMPLAINT_WINDOW_MS : false;
  return {
    canComplain: order.fulfillmentType === "DELIVERY" && !tooLate && !["CANCELLED", "REFUNDED"].includes(order.status),
    // « Non conforme » n'est pas un problème de livraison : il se signale au point de retrait.
    reasons: Object.entries(COMPLAINT_REASONS)
      .filter(([value]) => value !== "NOT_AS_ORDERED")
      .map(([value, label]) => ({ value, label })),
    complaints: rows.map((row) => ({
      id: row.id,
      reason: row.reason,
      reasonLabel: COMPLAINT_REASONS[row.reason as ComplaintReason] ?? row.reason,
      description: row.description,
      status: row.status,
      statusLabel: COMPLAINT_STATUSES[row.status as ComplaintStatus] ?? row.status,
      resolution: isOpenComplaint(row.status) ? null : row.resolution,
      createdAt: row.createdAt.toISOString(),
    })),
  };
}

export async function createComplaint(userId: string, orderId: string, reason: ComplaintReason, description: string) {
  const view = await orderComplaints(userId, orderId);
  if (!view.canComplain) throw fail("Cette commande ne permet plus de signaler un problème de livraison");
  const order = await withDbRetry(() =>
    prisma.order.findUniqueOrThrow({
      where: { id: orderId },
      select: { status: true, courierId: true, deliveryCompanyId: true, courier: { select: { companyId: true } } },
    }),
  );
  const companyId = order.courier?.companyId ?? order.deliveryCompanyId;
  const complaint = await withDbRetry(() =>
    prisma.$transaction(async (tx) => {
      // Verrou sur la commande : deux envois simultanés ne font qu'une plainte.
      await tx.$executeRaw`SELECT 1 FROM "order" WHERE "id" = ${orderId} FOR UPDATE`;
      const same = await tx.deliveryComplaint.count({ where: { orderId, reason, status: { in: OPEN_COMPLAINTS } } });
      if (same) throw fail("Ce problème est déjà signalé et en cours de traitement", 409, "DUPLICATE");
      const row = await tx.deliveryComplaint.create({
        data: { orderId, buyerId: userId, companyId, courierId: order.courierId, reason, description },
      });
      await tx.deliveryEvent.create({
        data: { orderId, status: order.status, note: `Plainte client : ${COMPLAINT_REASONS[reason]}`, actorUserId: userId },
      });
      return row;
    }),
  );
  await tell(
    await platformUserIds(),
    `complaint:${complaint.id}`,
    "Nouvelle plainte de livraison",
    `Commande ${ref(orderId)} : ${COMPLAINT_REASONS[reason]}.`,
    "/shops/admin/supervision",
  );
  return complaint;
}

export async function listComplaints(tab: "open" | "closed") {
  const rows = await withDbRetry(() =>
    prisma.deliveryComplaint.findMany({
      where: { status: tab === "open" ? { in: OPEN_COMPLAINTS } : { notIn: OPEN_COMPLAINTS } },
      orderBy: { createdAt: tab === "open" ? "asc" : "desc" },
      take: 100,
      include: { order: { select: { product: { select: { title: true } }, shop: { select: { name: true } } } } },
    }),
  );
  const companies = await companyNames(rows.map((row) => row.companyId));
  return rows.map((row) => ({
    id: row.id,
    orderId: row.orderId,
    reference: ref(row.orderId),
    title: row.order.product.title,
    shop: row.order.shop.name,
    company: row.companyId ? (companies.get(row.companyId) ?? null) : null,
    reasonLabel: COMPLAINT_REASONS[row.reason as ComplaintReason] ?? row.reason,
    status: row.status,
    statusLabel: COMPLAINT_STATUSES[row.status as ComplaintStatus] ?? row.status,
    escalated: Boolean(row.escalatedAt),
    createdAt: row.createdAt.toISOString(),
  }));
}

export async function companyNames(ids: (string | null)[]) {
  const wanted = [...new Set(ids.filter((id): id is string => Boolean(id)))];
  const rows = await withDbRetry(() =>
    prisma.courierCompany.findMany({ where: { id: { in: wanted } }, select: { id: true, legalName: true } }),
  );
  return new Map(rows.map((row) => [row.id, row.legalName]));
}

/** Dossier complet d'une commande contestée (équipe Kuetu Shop seulement). */
export async function complaintDossier(complaintId: string) {
  const complaint = await withDbRetry(() => prisma.deliveryComplaint.findUnique({ where: { id: complaintId } }));
  if (!complaint) throw fail("Plainte introuvable", 404, "NOT_FOUND");
  const orderId = complaint.orderId;
  const order = await withDbRetry(() =>
    prisma.order.findUniqueOrThrow({
      where: { id: orderId },
      include: {
        product: { select: { title: true } },
        shop: { select: { name: true } },
        buyer: { select: { name: true, phone: true } },
        courier: { select: { id: true, name: true, phone: true, companyId: true } },
        deliveryEvents: { orderBy: { createdAt: "asc" }, include: { actor: { select: { name: true } } } },
        deliveryProofs: { orderBy: { createdAt: "asc" } },
        deliveryIncidents: { orderBy: { createdAt: "asc" } },
        deliveryMessages: { orderBy: { createdAt: "asc" }, take: 200 },
        deliveryLocations: { orderBy: { recordedAt: "desc" }, take: 1 },
        assignmentLog: { orderBy: { startedAt: "asc" } },
        etaLog: { orderBy: { createdAt: "asc" }, take: 100 },
        complaints: { orderBy: { createdAt: "asc" } },
      },
    }),
  );
  const actions = await withDbRetry(() =>
    prisma.supervisionAction.findMany({ where: { orderId }, orderBy: { createdAt: "asc" } }),
  );
  const companies = await companyNames([complaint.companyId, ...order.assignmentLog.map((row) => row.companyId)]);
  const position = order.deliveryLocations[0];
  return {
    complaint: {
      ...complaint,
      reasonLabel: COMPLAINT_REASONS[complaint.reason as ComplaintReason] ?? complaint.reason,
      statusLabel: COMPLAINT_STATUSES[complaint.status as ComplaintStatus] ?? complaint.status,
      company: complaint.companyId ? (companies.get(complaint.companyId) ?? null) : null,
    },
    statuses: Object.entries(COMPLAINT_STATUSES)
      .filter(([value]) => canMoveComplaint(complaint.status, value))
      .map(([value, label]) => ({ value, label })),
    order: {
      id: order.id,
      reference: ref(order.id),
      title: order.product.title,
      shop: order.shop.name,
      status: order.status,
      stage: order.deliveryStage,
      buyer: order.buyer,
      courier: order.courier,
      paidAt: order.paidAt,
      acceptedAt: order.courierAcceptedAt,
      pickedUpAt: order.courierPickedUpAt,
      promisedAt: order.etaPromisedAt,
      etaAt: order.etaAt,
      dueAt: order.deliveryDueAt,
      deliveredAt: order.deliveredAt,
    },
    assignments: order.assignmentLog.map((row) => ({
      ...row,
      company: row.companyId ? (companies.get(row.companyId) ?? null) : null,
    })),
    etaHistory: order.etaLog,
    events: order.deliveryEvents.map((event) => ({
      id: event.id,
      at: event.createdAt,
      status: event.status,
      note: event.note,
      by: event.actor?.name ?? null,
    })),
    proofs: order.deliveryProofs,
    incidents: order.deliveryIncidents,
    messages: order.deliveryMessages.map((message) => ({
      id: message.id,
      from: message.fromRole,
      body: message.body,
      at: message.createdAt,
    })),
    position: position ? { lat: position.lat, lng: position.lng, at: position.recordedAt } : null,
    complaints: order.complaints.map((row) => ({
      id: row.id,
      reasonLabel: COMPLAINT_REASONS[row.reason as ComplaintReason] ?? row.reason,
      statusLabel: COMPLAINT_STATUSES[row.status as ComplaintStatus] ?? row.status,
    })),
    actions: actions.map(actionView),
  };
}

export async function moveComplaint(actorUserId: string, complaintId: string, status: ComplaintStatus, note: string) {
  const complaint = await withDbRetry(() => prisma.deliveryComplaint.findUnique({ where: { id: complaintId } }));
  if (!complaint) throw fail("Plainte introuvable", 404, "NOT_FOUND");
  if (!canMoveComplaint(complaint.status, status)) throw fail("Ce changement de statut n'est pas possible");
  if (note.length < 5) throw fail("Expliquez la décision (5 caractères au moins)", 400);
  if (status === "PARTNER_ASKED" && !complaint.companyId) throw fail("Aucune société sur cette commande");
  const closing = !isOpenComplaint(status);
  const moved = await withDbRetry(() =>
    prisma.deliveryComplaint.updateMany({
      where: { id: complaintId, status: complaint.status },
      data: { status, resolution: closing ? note : complaint.resolution, closedAt: closing ? new Date() : null },
    }),
  );
  if (!moved.count) throw fail("La plainte a changé, rechargez");
  await recordAction({
    kind: "COMPLAINT_STATUS",
    reason: note,
    actorUserId,
    complaintId,
    orderId: complaint.orderId,
    companyId: complaint.companyId,
    details: { from: complaint.status, to: status },
  });
  if (status === "PARTNER_ASKED") {
    await requestFromPartner(actorUserId, "EXPLANATION_REQUEST", {
      companyId: complaint.companyId!,
      reason: note,
      orderId: complaint.orderId,
      complaintId,
    });
  }
  await tell(
    [complaint.buyerId],
    `complaint-status:${complaintId}:${status}:${Date.now()}`,
    "Votre signalement avance",
    `${COMPLAINT_STATUSES[status]}${closing ? ` : ${note}` : ""}`,
    `/orders/${complaint.orderId}`,
  );
}

// ─── Demandes, avertissements, réponses et contestations ───────────

export async function requestFromPartner(
  actorUserId: string,
  kind: "EXPLANATION_REQUEST" | "PLAN_REQUEST" | "WARNING" | "NOTE",
  input: { companyId: string; reason: string; orderId?: string | null; complaintId?: string | null },
) {
  if (input.reason.length < 5) throw fail("Motif requis (5 caractères au moins)", 400);
  const company = await withDbRetry(() => prisma.courierCompany.findUnique({ where: { id: input.companyId }, select: { id: true } }));
  if (!company) throw fail("Société introuvable", 404, "NOT_FOUND");
  const action = await recordAction({ kind, actorUserId, ...input });
  if (kind !== "NOTE") {
    const notified = await tell(
      await companyUserIds(input.companyId),
      `supervision:${action.id}`,
      ACTION_KINDS[kind],
      input.reason.slice(0, 180),
      `/partner/${input.companyId}`,
    );
    await withDbRetry(() => prisma.supervisionAction.update({ where: { id: action.id }, data: { details: { notified } } }));
  }
  return action;
}

function actionView(row: Awaited<ReturnType<typeof prisma.supervisionAction.findMany>>[number]) {
  const kind = row.kind as ActionKind;
  return {
    id: row.id,
    kind: row.kind,
    kindLabel: ACTION_KINDS[kind] ?? row.kind,
    companyId: row.companyId,
    orderId: row.orderId,
    reason: row.reason,
    by: row.actorName,
    at: row.createdAt,
    details: row.details,
    response: row.response,
    contest: row.contest,
    contestDecision: row.contestDecision,
    awaitingResponse: ANSWERABLE.includes(kind) && !row.response,
    canContest: CONTESTABLE.includes(kind) && !row.contest,
  };
}

export async function listActions(companyId?: string) {
  const rows = await withDbRetry(() =>
    prisma.supervisionAction.findMany({
      // La société ne voit que ce qui la concerne, pas les notes internes.
      where: companyId ? { companyId, kind: { notIn: ["NOTE", "COMPLAINT_STATUS"] } } : {},
      orderBy: { createdAt: "desc" },
      take: 150,
    }),
  );
  const companies = await companyNames(rows.map((row) => row.companyId));
  return rows.map((row) => ({ ...actionView(row), company: row.companyId ? (companies.get(row.companyId) ?? null) : null }));
}

export async function partnerReply(companyId: string, userId: string, actionId: string, text: string, mode: "respond" | "contest") {
  if (text.length < 5) throw fail("Réponse trop courte", 400);
  const action = await withDbRetry(() => prisma.supervisionAction.findFirst({ where: { id: actionId, companyId } }));
  if (!action) throw fail("Élément introuvable", 404, "NOT_FOUND");
  const kind = action.kind as ActionKind;
  if (mode === "respond" ? !ANSWERABLE.includes(kind) : !CONTESTABLE.includes(kind)) throw fail("Action impossible ici");
  const done = await withDbRetry(() =>
    prisma.supervisionAction.updateMany({
      where: { id: actionId, ...(mode === "respond" ? { response: null } : { contest: null }) },
      data: mode === "respond" ? { response: text, respondedAt: new Date() } : { contest: text, contestedAt: new Date() },
    }),
  );
  if (!done.count) throw fail("Déjà envoyé");
  if (mode === "respond" && action.complaintId) {
    await withDbRetry(() => prisma.deliveryComplaint.update({ where: { id: action.complaintId! }, data: { partnerReply: text } }));
  }
  await tell(
    await platformUserIds(),
    `supervision-${mode}:${actionId}`,
    mode === "respond" ? "Réponse d'une société de livraison" : "Sanction contestée",
    text.slice(0, 180),
    "/shops/admin/supervision",
  );
  void userId;
}

export async function decideContest(actorUserId: string, actionId: string, decision: string) {
  if (decision.length < 5) throw fail("Motivez la décision", 400);
  const action = await withDbRetry(() => prisma.supervisionAction.findUnique({ where: { id: actionId } }));
  if (!action?.contest) throw fail("Aucune contestation", 404, "NOT_FOUND");
  const done = await withDbRetry(() =>
    prisma.supervisionAction.updateMany({ where: { id: actionId, contestDecision: null }, data: { contestDecision: decision } }),
  );
  if (!done.count) throw fail("Déjà tranchée");
  if (action.companyId) {
    await tell(await companyUserIds(action.companyId), `contest-decision:${actionId}`, "Contestation examinée", decision.slice(0, 180), `/partner/${action.companyId}`);
  }
  void actorUserId;
}

// ─── Incidents ─────────────────────────────────────────────────────

export async function listIncidents(tab: "open" | "closed") {
  const rows = await withDbRetry(() =>
    prisma.deliveryIncident.findMany({
      where: tab === "open" ? { resolvedAt: null } : { resolvedAt: { not: null } },
      orderBy: { createdAt: tab === "open" ? "asc" : "desc" },
      take: 100,
      include: { order: { select: { product: { select: { title: true } }, courier: { select: { name: true, companyId: true } } } } },
    }),
  );
  const companies = await companyNames(rows.map((row) => row.order.courier?.companyId ?? null));
  return rows.map((row) => ({
    id: row.id,
    orderId: row.orderId,
    reference: ref(row.orderId),
    title: row.order.product.title,
    courier: row.order.courier?.name ?? null,
    company: companies.get(row.order.courier?.companyId ?? "") ?? null,
    type: row.type,
    note: row.note,
    photoUrl: row.photoUrl,
    createdAt: row.createdAt,
    resolvedAt: row.resolvedAt,
  }));
}

export async function closeIncident(actorUserId: string, incidentId: string, note: string) {
  if (note.length < 5) throw fail("Expliquez comment l'incident est clos", 400);
  const incident = await withDbRetry(() => prisma.deliveryIncident.findUnique({ where: { id: incidentId } }));
  if (!incident) throw fail("Incident introuvable", 404, "NOT_FOUND");
  const done = await withDbRetry(() =>
    prisma.deliveryIncident.updateMany({ where: { id: incidentId, resolvedAt: null }, data: { status: "RESOLVED", resolvedAt: new Date() } }),
  );
  if (!done.count) throw fail("Incident déjà clos");
  await recordAction({ kind: "INCIDENT_CLOSED", reason: note, actorUserId, incidentId, orderId: incident.orderId, courierId: incident.courierId });
}
