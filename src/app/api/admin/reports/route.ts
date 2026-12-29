import { NextResponse } from "next/server";
import { z } from "zod";
import {
  REPORT_TARGET_LABEL,
  URGENT_REASONS,
  reasonLabel,
  type ReportTarget,
} from "@/lib/content-reports";
import { assertChipShopOwner } from "@/lib/kyc";
import { prisma, withDbRetry } from "@/lib/prisma";
import { getSession } from "@/lib/session";

async function requireAdmin() {
  const session = await getSession();
  if (!session) {
    return {
      error: NextResponse.json({ error: "Non authentifié" }, { status: 401 }),
    };
  }
  const { isOwner } = await assertChipShopOwner(session.user.id);
  if (!isOwner) {
    return {
      error: NextResponse.json(
        { error: "Réservé à l'owner ou à un admin Kwetu Shop" },
        { status: 403 },
      ),
    };
  }
  return { userId: session.user.id };
}

type Snapshot = { label?: string; excerpt?: string | null; href?: string | null };

/** File des signalements (ouverts par défaut), urgents d'abord. */
export async function GET(req: Request) {
  const auth = await requireAdmin();
  if ("error" in auth) return auth.error;

  const url = new URL(req.url);
  const status = url.searchParams.get("status") === "closed" ? "closed" : "open";
  const rows = await withDbRetry(() =>
    prisma.contentReport.findMany({
      where:
        status === "open"
          ? { status: "OPEN" }
          : { status: { in: ["ACTIONED", "DISMISSED"] } },
      orderBy: status === "open" ? { createdAt: "asc" } : { resolvedAt: "desc" },
      take: 200,
      include: { reporter: { select: { id: true, name: true } } },
    }),
  );

  const targetIds = [...new Set(rows.map((r) => r.targetUserId).filter(Boolean))] as string[];
  const [counts, targetUsers] = await Promise.all([
    withDbRetry(() =>
      prisma.contentReport.groupBy({
        by: ["targetType", "targetId"],
        where: {
          status: "OPEN",
          targetId: { in: [...new Set(rows.map((r) => r.targetId))] },
        },
        _count: { _all: true },
      }),
    ),
    targetIds.length
      ? withDbRetry(() =>
          prisma.user.findMany({
            where: { id: { in: targetIds } },
            select: { id: true, name: true, disabledAt: true },
          }),
        )
      : Promise.resolve([]),
  ]);
  const countOf = new Map(
    counts.map((c) => [`${c.targetType}:${c.targetId}`, c._count._all]),
  );
  const userOf = new Map(targetUsers.map((u) => [u.id, u]));

  const reports = rows.map((r) => {
    const snap = (r.snapshot ?? {}) as Snapshot;
    const owner = r.targetUserId ? userOf.get(r.targetUserId) : undefined;
    return {
      id: r.id,
      targetType: r.targetType,
      targetTypeLabel: REPORT_TARGET_LABEL[r.targetType as ReportTarget] ?? r.targetType,
      targetId: r.targetId,
      reason: r.reason,
      reasonLabel: reasonLabel(r.reason),
      urgent: URGENT_REASONS.has(r.reason),
      details: r.details,
      label: snap.label ?? r.targetId,
      excerpt: snap.excerpt ?? null,
      href: snap.href ?? null,
      sameTargetOpen: countOf.get(`${r.targetType}:${r.targetId}`) ?? 0,
      reporter: r.reporter,
      targetUser: owner
        ? { id: owner.id, name: owner.name, disabled: Boolean(owner.disabledAt) }
        : null,
      status: r.status,
      resolution: r.resolution,
      createdAt: r.createdAt.toISOString(),
      resolvedAt: r.resolvedAt?.toISOString() ?? null,
    };
  });
  if (status === "open") {
    reports.sort(
      (a, b) =>
        Number(b.urgent) - Number(a.urgent) ||
        b.sameTargetOpen - a.sameTargetOpen ||
        a.createdAt.localeCompare(b.createdAt),
    );
  }
  return NextResponse.json({ reports });
}

const actionSchema = z.object({
  id: z.string().min(1),
  action: z.enum(["dismiss", "resolve", "hide_product", "remove_content", "suspend_user"]),
  note: z.string().trim().max(500).optional().nullable(),
});

const RESOLUTION: Record<z.infer<typeof actionSchema>["action"], string> = {
  dismiss: "Classé sans suite",
  resolve: "Traité",
  hide_product: "Produit masqué",
  remove_content: "Contenu supprimé",
  suspend_user: "Compte suspendu",
};

/** Traiter un signalement : s'applique à tous les signalements ouverts du même contenu. */
export async function POST(req: Request) {
  const auth = await requireAdmin();
  if ("error" in auth) return auth.error;

  let body: z.infer<typeof actionSchema>;
  try {
    body = actionSchema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "Action invalide" }, { status: 400 });
  }
  const report = await withDbRetry(() =>
    prisma.contentReport.findUnique({ where: { id: body.id } }),
  );
  if (!report) {
    return NextResponse.json({ error: "Signalement introuvable" }, { status: 404 });
  }
  if (report.status !== "OPEN") {
    return NextResponse.json({ error: "Signalement déjà traité" }, { status: 409 });
  }

  try {
    if (body.action === "hide_product") {
      if (report.targetType !== "PRODUCT") throw new Error("Ce n'est pas un produit");
      await withDbRetry(() =>
        prisma.product.updateMany({
          where: { id: report.targetId },
          data: { status: "HIDDEN" },
        }),
      );
    }
    if (body.action === "remove_content") {
      if (report.targetType === "STORY") {
        await withDbRetry(() =>
          prisma.shopStory.deleteMany({ where: { id: report.targetId } }),
        );
      } else if (report.targetType === "COMMENT") {
        await withDbRetry(() =>
          prisma.productComment.deleteMany({ where: { id: report.targetId } }),
        );
      } else if (report.targetType === "LIVE_CHAT") {
        await withDbRetry(() =>
          prisma.liveChatMessage.deleteMany({ where: { id: report.targetId } }),
        );
      } else {
        throw new Error("Suppression directe impossible pour ce type");
      }
    }
    if (body.action === "suspend_user") {
      const userId = report.targetUserId;
      if (!userId) throw new Error("Aucun compte associé");
      const { isOwner } = await assertChipShopOwner(userId);
      if (isOwner) throw new Error("Impossible de suspendre un compte plateforme");
      await withDbRetry(() =>
        prisma.$transaction(async (tx) => {
          await tx.user.update({
            where: { id: userId },
            data: { disabledAt: new Date(), disabledReason: "REPORT" },
          });
          await tx.session.deleteMany({ where: { userId } });
          const shops = await tx.shop.findMany({
            where: { ownerUserId: userId },
            select: { id: true },
          });
          const shopIds = shops.map((s) => s.id);
          if (shopIds.length) {
            await tx.shop.updateMany({
              where: { id: { in: shopIds } },
              data: { isActive: false },
            });
            await tx.product.updateMany({
              where: { shopId: { in: shopIds }, status: "ACTIVE" },
              data: { status: "HIDDEN" },
            });
          }
        }),
      );
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : "Action impossible";
    return NextResponse.json({ error: message }, { status: 400 });
  }

  const note = body.note?.trim();
  const resolution = note ? `${RESOLUTION[body.action]} — ${note}` : RESOLUTION[body.action];
  const closed = await withDbRetry(() =>
    prisma.contentReport.updateMany({
      where: {
        status: "OPEN",
        OR: [
          { id: report.id },
          { targetType: report.targetType, targetId: report.targetId },
        ],
      },
      data: {
        status: body.action === "dismiss" ? "DISMISSED" : "ACTIONED",
        resolution,
        resolvedById: auth.userId,
        resolvedAt: new Date(),
      },
    }),
  );
  return NextResponse.json({ ok: true, closed: closed.count });
}
