import { NextResponse } from "next/server";
import { z } from "zod";
import {
  DEFAULT_BOOST_CONFIG,
  loadBoostConfig,
  parseBoostConfig,
  saveBoostConfig,
} from "@/lib/boost/config";
import { summarizeCampaign } from "@/lib/boost/campaigns";
import { invalidateCampaignCache } from "@/lib/boost/serve";
import { assertChipShopOwner } from "@/lib/kyc";
import { prisma, withDbRetry } from "@/lib/prisma";
import { getSession } from "@/lib/session";

/**
 * Administration ShipBoost (owner Kuetu Shop) :
 *   GET   supervision (campagnes, zones, budgets, sous-performantes,
 *         suspendues) + réglages et leur historique ;
 *   PATCH nouvelle version des réglages (jamais d'écrasement) ;
 *   POST  action sur une campagne (pause, reprise, suspension, priorité).
 */
async function requireOwner() {
  const session = await getSession();
  if (!session) {
    return { error: NextResponse.json({ error: "Non authentifié" }, { status: 401 }) };
  }
  const { isOwner } = await assertChipShopOwner(session.user.id);
  if (!isOwner) {
    return { error: NextResponse.json({ error: "Accès refusé" }, { status: 403 }) };
  }
  return { userId: session.user.id };
}

export async function GET(req: Request) {
  const auth = await requireOwner();
  if ("error" in auth) return auth.error;
  const url = new URL(req.url);
  const filter = url.searchParams.get("filter") ?? "active";
  const cfg = await loadBoostConfig();
  const now = new Date();

  const where =
    filter === "suspended"
      ? { status: { in: ["SUSPENDED", "PAUSED"] } }
      : filter === "ended"
        ? { status: "COMPLETED" }
        : { status: "ACTIVE" };
  const [rows, byStatus, zones, history] = await Promise.all([
    withDbRetry(() =>
      prisma.shopBoost.findMany({
        where,
        orderBy: { endsAt: filter === "ended" ? "desc" : "asc" },
        take: 200,
        include: {
          product: { select: { title: true } },
          shop: { select: { name: true } },
        },
      }),
    ),
    withDbRetry(() =>
      prisma.shopBoost.groupBy({
        by: ["status"],
        _count: { _all: true },
        _sum: { impressions: true, served: true, clicks: true, budgetCents: true },
      }),
    ),
    withDbRetry(() =>
      prisma.shopBoost.groupBy({
        by: ["targetCity", "targetCommune"],
        where: { status: "ACTIVE" },
        _count: { _all: true },
        _sum: { impressions: true },
        orderBy: { _count: { id: "desc" } },
        take: 30,
      }),
    ),
    withDbRetry(() =>
      prisma.boostConfiguration.findMany({
        orderBy: { version: "desc" },
        take: 30,
        select: { version: true, values: true, changedById: true, reason: true, createdAt: true },
      }),
    ),
  ]);

  const authors = await withDbRetry(() =>
    prisma.user.findMany({
      where: { id: { in: history.map((h) => h.changedById).filter((v): v is string => Boolean(v)) } },
      select: { id: true, name: true },
    }),
  );
  const authorName = new Map(authors.map((a) => [a.id, a.name]));

  const campaigns = rows.map((row) => ({
    ...summarizeCampaign(row, cfg, now),
    productTitle: row.product.title,
    shopName: row.shop.name,
    priority: row.priority,
  }));
  return NextResponse.json({
    campaigns,
    underperforming: campaigns.filter((c) => c.status === "ACTIVE" && c.estimate.behind).length,
    totals: byStatus.map((s) => ({
      status: s.status,
      count: s._count._all,
      impressions: s._sum.impressions ?? 0,
      opportunities: s._sum.served ?? 0,
      clicks: s._sum.clicks ?? 0,
      budgetCents: s._sum.budgetCents ?? 0,
    })),
    zones: zones.map((z) => ({
      city: z.targetCity,
      commune: z.targetCommune,
      campaigns: z._count._all,
      impressions: z._sum.impressions ?? 0,
    })),
    config: cfg,
    defaults: DEFAULT_BOOST_CONFIG,
    history: history.map((h) => ({
      version: h.version,
      values: parseBoostConfig(h.values),
      changedBy: h.changedById ? (authorName.get(h.changedById) ?? "—") : null,
      reason: h.reason,
      createdAt: h.createdAt.toISOString(),
    })),
  });
}

const patchSchema = z.object({
  values: z.record(z.string(), z.unknown()),
  reason: z.string().max(300).optional(),
});

export async function PATCH(req: Request) {
  const auth = await requireOwner();
  if ("error" in auth) return auth.error;
  let body: z.infer<typeof patchSchema>;
  try {
    body = patchSchema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "Réglages invalides" }, { status: 400 });
  }
  try {
    const saved = await saveBoostConfig({
      values: body.values,
      changedById: auth.userId,
      reason: body.reason ?? null,
    });
    invalidateCampaignCache();
    return NextResponse.json(saved);
  } catch (error) {
    const message =
      error instanceof z.ZodError
        ? error.issues.map((i) => `${i.path.join(".")} : ${i.message}`).join(" · ")
        : "Enregistrement impossible";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}

const actionSchema = z.object({
  boostId: z.string().min(1).max(40),
  action: z.enum(["pause", "resume", "suspend", "priority"]),
  priority: z.number().min(0.1).max(5).optional(),
  reason: z.string().max(200).optional(),
});

export async function POST(req: Request) {
  const auth = await requireOwner();
  if ("error" in auth) return auth.error;
  let body: z.infer<typeof actionSchema>;
  try {
    body = actionSchema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "Action invalide" }, { status: 400 });
  }
  const now = new Date();
  const reason = `admin:${body.reason?.trim() || body.action}`;
  const data =
    body.action === "priority"
      ? { priority: body.priority ?? 1 }
      : body.action === "resume"
        ? { status: "ACTIVE", statusReason: null, statusAt: now }
        : {
            status: body.action === "pause" ? "PAUSED" : "SUSPENDED",
            statusReason: reason,
            statusAt: now,
          };
  // Une campagne terminée ne se relance pas ; une campagne finie reste finie.
  const updated = await prisma.shopBoost.updateMany({
    where: { id: body.boostId, status: { not: "COMPLETED" }, endsAt: { gt: now } },
    data,
  });
  if (updated.count !== 1) {
    return NextResponse.json({ error: "Campagne terminée ou introuvable" }, { status: 409 });
  }
  invalidateCampaignCache();
  return NextResponse.json({ ok: true });
}
