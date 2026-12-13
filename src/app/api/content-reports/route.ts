import { NextResponse } from "next/server";
import { z } from "zod";
import {
  REPORT_REASONS,
  REPORT_REASON_CODES,
  REPORT_TARGETS,
  resolveReportTarget,
} from "@/lib/content-reports";
import { prisma, withDbRetry } from "@/lib/prisma";
import { takeRateLimit } from "@/lib/rate-limit";
import { getSession } from "@/lib/session";

const schema = z.object({
  targetType: z.enum(REPORT_TARGETS),
  targetId: z.string().trim().min(1).max(64),
  reason: z.enum(REPORT_REASON_CODES),
  details: z.string().trim().max(1000).optional().nullable(),
});

const DAY_MS = 86_400_000;
const MAX_PER_DAY = 40;

/** Motifs disponibles (l'app mobile embarque la même liste). */
export async function GET() {
  return NextResponse.json(
    { reasons: REPORT_REASONS, targets: REPORT_TARGETS },
    { headers: { "Cache-Control": "public, max-age=300, s-maxage=3600" } },
  );
}

/** Signaler un contenu ou un compte. */
export async function POST(req: Request) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json(
      { error: "Connecte-toi pour signaler un contenu." },
      { status: 401 },
    );
  }
  const userId = session.user.id;

  let body: z.infer<typeof schema>;
  try {
    body = schema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "Signalement invalide" }, { status: 400 });
  }

  if (!takeRateLimit(`content-report:${userId}`, 12, 10 * 60_000)) {
    return NextResponse.json(
      { error: "Trop de signalements d'un coup. Réessaie dans quelques minutes." },
      { status: 429 },
    );
  }

  const resolved = await resolveReportTarget(body.targetType, body.targetId, userId);
  if (!resolved.ok) {
    return NextResponse.json({ error: resolved.error }, { status: resolved.status });
  }
  const { target } = resolved;
  if (target.ownerUserId === userId && body.targetType !== "CONVERSATION") {
    return NextResponse.json(
      { error: "Tu ne peux pas signaler ton propre contenu." },
      { status: 400 },
    );
  }

  const details = body.details?.trim() || null;
  const snapshot = {
    label: target.label,
    excerpt: target.excerpt ?? null,
    href: target.href,
  };

  // Même contenu déjà signalé par cette personne et pas encore traité :
  // on met à jour au lieu d'empiler des doublons.
  const existing = await withDbRetry(() =>
    prisma.contentReport.findFirst({
      where: {
        reporterId: userId,
        targetType: body.targetType,
        targetId: body.targetId,
        status: "OPEN",
      },
      select: { id: true },
    }),
  );
  if (existing) {
    await withDbRetry(() =>
      prisma.contentReport.update({
        where: { id: existing.id },
        data: { reason: body.reason, details, snapshot },
      }),
    );
    return NextResponse.json({ ok: true, id: existing.id, updated: true });
  }

  const today = await withDbRetry(() =>
    prisma.contentReport.count({
      where: { reporterId: userId, createdAt: { gte: new Date(Date.now() - DAY_MS) } },
    }),
  );
  if (today >= MAX_PER_DAY) {
    return NextResponse.json(
      { error: "Limite de signalements atteinte pour aujourd'hui." },
      { status: 429 },
    );
  }

  const row = await withDbRetry(() =>
    prisma.contentReport.create({
      data: {
        reporterId: userId,
        targetType: body.targetType,
        targetId: body.targetId,
        targetUserId: target.ownerUserId,
        reason: body.reason,
        details,
        snapshot,
      },
      select: { id: true },
    }),
  );
  return NextResponse.json({ ok: true, id: row.id }, { status: 201 });
}
